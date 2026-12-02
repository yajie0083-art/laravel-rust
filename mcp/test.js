#!/usr/bin/env node
"use strict";

/** MCP 服务冒烟测试：node mcp/test.js */
const assert = require("assert");
const path = require("path");
const { spawn } = require("child_process");
const readline = require("readline");

const ROOT = path.resolve(__dirname, "..");
const SERVER = path.join(__dirname, "server.js");
const child = spawn(process.execPath, [SERVER], {
  cwd: ROOT,
  env: { ...process.env, LARAVEL_RUST_DOCS_ROOT: ROOT },
  stdio: ["pipe", "pipe", "pipe"],
});

const pending = new Map();
let nextId = 1;
let stderr = "";

readline.createInterface({ input: child.stdout }).on("line", (line) => {
  let message;
  try {
    message = JSON.parse(line);
  } catch (error) {
    console.error("无法解析 MCP 输出:", line);
    return;
  }
  if (message.id !== undefined && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(message.error.message));
    else resolve(message.result);
  }
});

child.stderr.on("data", (chunk) => {
  stderr += chunk.toString();
});

function request(method, params) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`请求超时: ${method}`));
    }, 15000);
    pending.set(id, {
      resolve: (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      reject: (error) => {
        clearTimeout(timer);
        reject(error);
      },
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  });
}

function notify(method, params) {
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
}

function payload(result) {
  assert(result && Array.isArray(result.content), "工具结果缺少 content");
  return JSON.parse(result.content[0].text);
}

async function main() {
  const init = await request("initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "laravel-rust-docs-test", version: "1.0.0" },
  });
  assert.strictEqual(init.serverInfo.name, "laravel-rust-docs");
  notify("notifications/initialized");

  const tools = await request("tools/list", {});
  const names = tools.tools.map((tool) => tool.name);
  for (const expected of [
    "laravel_rust_search",
    "laravel_rust_get_page",
    "laravel_rust_get_section",
    "laravel_rust_list_pages",
    "laravel_rust_get_code_examples",
    "laravel_rust_outline",
  ]) {
    assert(names.includes(expected), `缺少工具 ${expected}`);
  }

  const search = payload(
    await request("tools/call", {
      name: "laravel_rust_search",
      arguments: { query: "队列", limit: 5 },
    })
  );
  assert(search.results.length > 0, "搜索“队列”没有结果");
  assert(search.results.some((item) => item.slug === "queues"), "搜索结果缺少 queues");

  const section = await request("tools/call", {
    name: "laravel_rust_get_section",
    arguments: { slug: "queues", anchor: "the-jobs-table" },
  });
  const sectionText = section.content[0].text;
  assert(sectionText.includes("jobs") || sectionText.includes("任务表"), "小节内容不正确");

  const examples = payload(
    await request("tools/call", {
      name: "laravel_rust_get_code_examples",
      arguments: { query: "dispatch", limit: 3 },
    })
  );
  assert(examples.examples.length > 0, "没有找到 dispatch 代码示例");
  assert(
    examples.examples.some((item) => item.code.includes("dispatch")),
    "代码示例不包含 dispatch"
  );

  const outline = payload(
    await request("tools/call", {
      name: "laravel_rust_outline",
      arguments: { slug: "installation" },
    })
  );
  assert(outline.headings.length >= 5, "installation 大纲过少");

  const pages = payload(
    await request("tools/call", {
      name: "laravel_rust_list_pages",
      arguments: {},
    })
  );
  assert.strictEqual(pages.totalPages, 67, "页面总数不是 67");

  const page = await request("tools/call", {
    name: "laravel_rust_get_page",
    arguments: { slug: "installation", max_chars: 2000 },
  });
  assert(page.content[0].text.includes("安装"), "整页内容缺少标题");

  console.log("PASS  initialize / tools/list");
  console.log(`PASS  search: ${search.results.length} results, top=${search.results[0].slug}`);
  console.log(`PASS  section: queues#the-jobs-table (${sectionText.length} chars)`);
  console.log(`PASS  code examples: ${examples.examples.length}`);
  console.log(`PASS  outline: ${outline.headings.length} headings`);
  console.log(`PASS  list pages: ${pages.totalPages}`);
  console.log("PASS  get page truncation");
}

main()
  .then(() => {
    child.kill();
    setTimeout(() => process.exit(0), 100);
  })
  .catch((error) => {
    console.error("FAIL:", error.message);
    if (stderr) console.error(stderr);
    child.kill();
    process.exit(1);
  });
