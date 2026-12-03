/**
 * JSDOM smoke test for site/assets/app.js
 * 用法: node tools/test_app_js.js
 */
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

const ROOT = path.resolve(__dirname, "..");
const SITE = path.join(ROOT, "site");
const html = fs.readFileSync(path.join(SITE, "rust", "installation.html"), "utf8");
const appJs = fs.readFileSync(path.join(SITE, "assets", "app.js"), "utf8");

const dom = new JSDOM(html, {
  url: "http://127.0.0.1:8099/rust/installation.html",
  runScripts: "outside-only",
  pretendToBeVisual: true,
});
const { window } = dom;
window.fetch = () =>
  Promise.resolve({
    json: () => Promise.resolve([]),
  });

const errors = [];
window.addEventListener("error", (event) => errors.push(event.message));
window.eval(appJs);

const results = [];
function check(name, condition, detail) {
  results.push({ name, ok: Boolean(condition), detail });
}

const doc = window.document;
const root = doc.documentElement;

check("页面标记 Rust 版本", root.getAttribute("data-docs-version") === "rust");
check(
  "搜索索引指向当前版本",
  (root.getAttribute("data-search-index") || "").includes("search-index-rust.json")
);

const themeBtn = doc.querySelector("[data-theme-toggle]");
themeBtn.click();
check("主题切换到深色", root.getAttribute("data-theme") === "dark", root.getAttribute("data-theme"));
check("主题写入 localStorage", window.localStorage.getItem("laravel-docs-theme") === "dark");
themeBtn.click();
check("主题切回浅色", root.getAttribute("data-theme") === "light", root.getAttribute("data-theme"));

const switcher = doc.querySelector("[data-version-switcher]");
const versionBtn = doc.querySelector("[data-version-toggle]");
const versionMenu = doc.querySelector("[data-version-menu]");
check("版本切换器存在", Boolean(switcher && versionBtn && versionMenu));
check("版本菜单默认关闭", versionMenu.hidden === true);
versionBtn.click();
check("版本菜单打开", versionMenu.hidden === false);
check("版本菜单包含 Rust / Go", versionMenu.querySelectorAll(".version-option").length === 2);
check(
  "当前版本标记正确",
  versionMenu.querySelector(".version-option.current .version-option-name").textContent.includes("Rust")
);
const goOption = Array.from(versionMenu.querySelectorAll(".version-option")).find((item) =>
  item.textContent.includes("Go")
);
check("Go 切换链接指向同名页面", goOption && goOption.getAttribute("href") === "../go/installation.html");
versionBtn.click();
check("版本菜单再次点击关闭", versionMenu.hidden === true);
versionBtn.click();
doc.body.click();
check("点击外部关闭版本菜单", versionMenu.hidden === true);
versionBtn.click();
doc.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
check("Esc 关闭版本菜单", versionMenu.hidden === true);

const menuBtn = doc.querySelector("[data-menu-btn]");
menuBtn.click();
check("移动端导航打开", doc.body.classList.contains("nav-open"));
doc.querySelector("[data-sidebar-close]").click();
check("移动端导航关闭", !doc.body.classList.contains("nav-open"));

const searchBtn = doc.querySelector("[data-search-open]");
const overlay = doc.querySelector("[data-search-overlay]");
searchBtn.click();
check("搜索弹层打开", overlay.hidden === false);

const input = doc.querySelector("[data-search-input]");
input.value = "路由";
input.dispatchEvent(new window.Event("input", { bubbles: true }));
window.setTimeout(() => {
  const resultsBox = doc.querySelector("[data-search-results]");
  check(
    "搜索无结果时显示空状态",
    resultsBox.textContent.includes("没有找到") || resultsBox.textContent.includes("正在加载")
  );

  const esc = new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true });
  doc.dispatchEvent(esc);
  check("Esc 关闭搜索", overlay.hidden === true);

  const failures = results.filter((r) => !r.ok);
  results.forEach((r) =>
    console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.detail ? "  (" + r.detail + ")" : ""}`)
  );
  if (errors.length) console.log("page errors:", errors);
  console.log(`\n${results.length - failures.length}/${results.length} passed`);
  process.exit(failures.length || errors.length ? 1 : 0);
}, 50);
