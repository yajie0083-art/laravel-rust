# Laravel Rust 文档 MCP 服务

一个零依赖的本地 MCP（Model Context Protocol）服务，把 `source/zh` 和 `source/en` 下的 67 篇 Laravel Rust 文档暴露给 AI 客户端。它只读本地文件，不访问网络。

## 工具

| 工具 | 作用 |
| --- | --- |
| `laravel_rust_search` | 全文搜索，返回页面/小节、锚点、摘要和官方链接 |
| `laravel_rust_get_page` | 读取整篇 Markdown（长文档会截断） |
| `laravel_rust_get_section` | 按锚点读取单个小节，适合大页面 |
| `laravel_rust_list_pages` | 按官方侧边栏列出章节和 67 篇文档 |
| `laravel_rust_get_code_examples` | 搜索代码示例，可按 `rust`、`shell`、`toml` 等过滤 |
| `laravel_rust_outline` | 列出页面的标题、层级和锚点 |

推荐调用顺序：

1. `laravel_rust_search({ query: "队列 重试", limit: 8 })`
2. `laravel_rust_outline({ slug: "queues" })`
3. `laravel_rust_get_section({ slug: "queues", anchor: "job-options" })`
4. `laravel_rust_get_code_examples({ query: "dispatch", language: "rust" })`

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
        "LARAVEL_RUST_DOCS_ROOT": "E:\\project\\laravel-rust-docs-zh"
      }
    }
  }
}
```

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

- `LARAVEL_RUST_DOCS_ROOT`：文档仓库根目录，默认为 `mcp/server.js` 的上一级目录。移动仓库后需要同步修改。

## 测试

```shell
npm run mcp:test
```

测试会启动服务，依次验证 `initialize`、`tools/list`、搜索“队列”、读取 `queues#the-jobs-table`、代码示例、目录和整页读取。

## 说明

- 服务在启动时把 Markdown 解析进内存；修改文档后重启服务即可生效。
- 搜索是本地字符串匹配，支持中文概念和英文 API 名，不依赖外部模型或网络。
- 所有路径都做了白名单校验，只允许读取 `source/zh`、`source/en` 下的文档。
- 完整使用规范见 `skill/laravel-rust-docs/SKILL.md`。
