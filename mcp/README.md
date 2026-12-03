# Laravel 中文文档 MCP 服务

一个零依赖的本地 MCP（Model Context Protocol）服务，把 `source/rust` 与 `source/go` 下的 Laravel 官方文档中文翻译和英文原文暴露给 AI 客户端。它只读本地文件，不访问网络。

默认版本是 **Rust**；所有工具都接受 `version` 参数，可取 `rust` 或 `go`。

## 工具

| 工具 | 作用 |
| --- | --- |
| `laravel_docs_search` | 全文搜索，返回版本、页面/小节、锚点、摘要和官方链接 |
| `laravel_docs_get_page` | 读取整篇 Markdown（长文档会截断） |
| `laravel_docs_get_section` | 按锚点读取单个小节，适合大页面 |
| `laravel_docs_list_pages` | 按官方侧边栏列出某个版本的章节和文档 |
| `laravel_docs_list_versions` | 列出 Rust / Go 两个版本、页面数和翻译进度 |
| `laravel_docs_get_code_examples` | 搜索代码示例，可按 `rust`、`go`、`shell`、`toml` 等过滤 |
| `laravel_docs_outline` | 列出页面在指定版本下的标题、层级和锚点 |

推荐调用顺序：

1. `laravel_docs_search({ query: "队列 重试", limit: 8, version: "rust" })`
2. `laravel_docs_outline({ slug: "queues", version: "rust" })`
3. `laravel_docs_get_section({ slug: "queues", anchor: "job-options", version: "rust" })`
4. `laravel_docs_get_code_examples({ query: "dispatch", language: "rust", version: "rust" })`

Go 版本把 `version` 换成 `"go"`，代码语言换成 `"go"` 即可。

旧版工具名（`laravel_rust_*`）仍可直接调用，会按 Rust 版本处理，但不再出现在工具列表中。

## 启动

```shell
cd E:\project\laravel-rust-docs-zh
node mcp/server.js
```

正常运行时不会向 stdout 打印日志（stdout 只走 JSON-RPC）；启动信息在 stderr。

## 在 Cursor 中配置

编辑全局 `C:\Users\Administrator\.cursor\mcp.json`，或当前项目的 `.cursor/mcp.json`：

```json
{
  "mcpServers": {
    "laravel-rust-docs": {
      "command": "node",
      "args": ["E:\\project\\laravel-rust-docs-zh\\mcp\\server.js"],
      "env": {
        "LARAVEL_DOCS_ROOT": "E:\\project\\laravel-rust-docs-zh"
      }
    }
  }
}
```

服务器名称可以继续叫 `laravel-rust-docs`，也可以改成 `laravel-docs`；工具本身同时支持两个版本。

保存后重启 Cursor，或重新加载 MCP 服务。

如果 Cursor 找不到 `node`，先在终端执行 `where node`，把输出的完整路径填到 `command`，例如：

```json
"command": "E:\\dev\\node\\node.exe"
```

### Cursor 工具权限（容易踩坑）

Cursor 默认对 MCP 工具逐次审批。如果 **Settings → Agents → Approvals & Execution** 里的 Run Mode 是 **Allowlist**，而服务不在白名单里，调用会被**直接拦截**，不会弹批准框。

在用户级 `C:\Users\Administrator\.cursor\permissions.json` 中加入：

```json
{
  "mcpAllowlist": [
    "laravel-rust-docs:*"
  ]
}
```

如果还要保留其他 MCP 服务，一并列出，例如：

```json
{
  "mcpAllowlist": [
    "laravel-rust-docs:*",
    "magpie-artifacts:*",
    "codegraph:*",
    "mysql:*"
  ]
}
```

说明：

- 每条格式是 `server:tool`，大小写不敏感，`*` 可通配；`laravel-rust-docs:*` 表示该服务下所有工具。
- 只要 `permissions.json` 里出现 `mcpAllowlist`，它会**整体替换** IDE 里的 MCP 白名单，所以要把想自动运行的服务器都列上。
- `permissions.json` 保存后自动重读；`mcp.json` 改动后仍需重启 Cursor。
- Run Mode 建议设为 **Auto-review**（默认）或 **Allowlist**。

## 在 Claude Desktop 中配置

编辑 `%APPDATA%\Claude\claude_desktop_config.json`，加入同样的 `mcpServers` 配置，然后重启 Claude Desktop。

## 环境变量

- `LARAVEL_DOCS_ROOT`：文档仓库根目录，默认为 `mcp/server.js` 的上一级目录。移动仓库后需要同步修改。
- `LARAVEL_RUST_DOCS_ROOT`：旧变量名，仍然兼容。

## 测试

```shell
npm run mcp:test
```

测试会启动服务，依次验证 `initialize`、`tools/list`、版本列表、Rust 搜索“队列”、读取 `queues#the-jobs-table`、代码示例、目录、整页读取，以及 Go 版本的搜索、目录和代码示例。

## 说明

- 服务在启动时把两个版本的 Markdown 解析进内存；修改文档后重启服务即可生效。
- 搜索是本地字符串匹配，支持中文概念和英文 API 名，不依赖外部模型或网络。
- 所有路径都做了白名单校验，只允许读取 `source/rust`、`source/go` 下的文档。
- Rust 使用规范见 `skill/laravel-rust-docs/SKILL.md`，Go 使用规范见 `skill/laravel-go-docs/SKILL.md`。
