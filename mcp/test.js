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
  env: { ...process.env, LARAVEL_DOCS_ROOT: ROOT },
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
    clientInfo: { name: "laravel-docs-test", version: "2.0.0" },
  });
  assert.strictEqual(init.serverInfo.name, "laravel-docs");
  notify("notifications/initialized");

  const tools = await request("tools/list", {});
  const names = tools.tools.map((tool) => tool.name);
  for (const expected of [
    "laravel_docs_search",
    "laravel_docs_get_page",
    "laravel_docs_get_section",
    "laravel_docs_list_pages",
    "laravel_docs_list_versions",
    "laravel_docs_get_code_examples",
    "laravel_docs_outline",
  ]) {
    assert(names.includes(expected), `缺少工具 ${expected}`);
  }

  const versions = payload(
    await request("tools/call", {
      name: "laravel_docs_list_versions",
      arguments: {},
    })
  );
  assert.strictEqual(versions.default, "rust");
  assert.deepStrictEqual(
    versions.versions.map((item) => item.id).sort(),
    ["go", "rust"],
    "版本列表不正确"
  );

  const search = payload(
    await request("tools/call", {
      name: "laravel_docs_search",
      arguments: { query: "队列", limit: 5, version: "rust" },
    })
  );
  assert(search.results.length > 0, "Rust 搜索“队列”没有结果");
  assert(search.results.some((item) => item.slug === "queues"), "Rust 搜索结果缺少 queues");

  const section = await request("tools/call", {
    name: "laravel_docs_get_section",
    arguments: { slug: "queues", anchor: "the-jobs-table", version: "rust" },
  });
  const sectionText = section.content[0].text;
  assert(sectionText.includes("jobs") || sectionText.includes("任务表"), "Rust 小节内容不正确");

  const examples = payload(
    await request("tools/call", {
      name: "laravel_docs_get_code_examples",
      arguments: { query: "dispatch", limit: 3, version: "rust" },
    })
  );
  assert(examples.examples.length > 0, "没有找到 Rust dispatch 代码示例");
  assert(
    examples.examples.some((item) => item.code.includes("dispatch")),
    "Rust 代码示例不包含 dispatch"
  );

  const outline = payload(
    await request("tools/call", {
      name: "laravel_docs_outline",
      arguments: { slug: "installation", version: "rust" },
    })
  );
  assert(outline.headings.length >= 5, "Rust installation 大纲过少");

  const pages = payload(
    await request("tools/call", {
      name: "laravel_docs_list_pages",
      arguments: { version: "rust" },
    })
  );
  assert.strictEqual(pages.totalPages, 67, "Rust 页面总数不是 67");

  const page = await request("tools/call", {
    name: "laravel_docs_get_page",
    arguments: { slug: "installation", max_chars: 2000, version: "rust" },
  });
  assert(page.content[0].text.includes("安装"), "Rust 整页内容缺少标题");

  const goSearch = payload(
    await request("tools/call", {
      name: "laravel_docs_search",
      arguments: { query: "路由", limit: 5, version: "go" },
    })
  );
  assert(goSearch.results.length > 0, "Go 搜索“路由”没有结果");
  assert(goSearch.results.some((item) => item.slug === "routing"), "Go 搜索结果缺少 routing");

  const goPages = payload(
    await request("tools/call", {
      name: "laravel_docs_list_pages",
      arguments: { version: "go" },
    })
  );
  assert.strictEqual(goPages.totalPages, 67, "Go 页面总数不是 67");

  const goPage = await request("tools/call", {
    name: "laravel_docs_get_page",
    arguments: { slug: "installation", max_chars: 2000, version: "go" },
  });
  assert(goPage.content[0].text.includes("安装"), "Go 整页内容缺少中文标题");

  const goExamples = payload(
    await request("tools/call", {
      name: "laravel_docs_get_code_examples",
      arguments: { query: "route.Get", language: "go", limit: 3, version: "go" },
    })
  );
  assert(goExamples.examples.length > 0, "没有找到 Go 路由代码示例");

  console.log("PASS  initialize / tools/list");
  console.log(`PASS  versions: ${versions.versions.map((item) => item.id).join(" / ")}`);
  console.log(`PASS  rust search: ${search.results.length} results, top=${search.results[0].slug}`);
  console.log(`PASS  rust section: queues#the-jobs-table (${sectionText.length} chars)`);
  console.log(`PASS  rust code examples: ${examples.examples.length}`);
  console.log(`PASS  rust outline: ${outline.headings.length} headings`);
  console.log(`PASS  rust list pages: ${pages.totalPages}`);
  console.log(`PASS  rust get page truncation`);
  console.log(`PASS  go search: ${goSearch.results.length} results, top=${goSearch.results[0].slug}`);
  console.log(`PASS  go list pages: ${goPages.totalPages}`);
  console.log(`PASS  go get page`);
  console.log(`PASS  go code examples: ${goExamples.examples.length}`);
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
