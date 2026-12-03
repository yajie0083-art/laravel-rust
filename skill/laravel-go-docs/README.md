# Laravel Go 文档 Skill

这个 Skill 让 AI 在写 Laravel Go（0.x Beta）代码前先查文档，而不是套用 Laravel PHP 或 Laravel Rust 的记忆。

## 安装

把整个 `laravel-go-docs` 文件夹复制到以下任一位置：

- Cursor（全局）：`C:\Users\Administrator\.cursor\skills\laravel-go-docs`
- Cursor（项目）：`<项目>\.cursor\skills\laravel-go-docs`
- Claude Code：`~/.claude/skills/laravel-go-docs`

然后重启编辑器或新开会话。Skill 通过 frontmatter 里的 `description` 自动触发，也可以在对话里直接说“用 laravel-go-docs skill”。

## 配合 MCP 使用

Skill 本身只提供使用规范；真正的文档检索由 `laravel-rust-docs` MCP 服务完成（工具名是通用的 `laravel_docs_*`，调用时传 `version: "go"`）。配置方式见仓库的 `mcp/README.md`。

没有 MCP 时，Skill 会让模型直接读取文档仓库：

- 中文：`source/go/zh/<slug>.md`
- 英文原文：`source/go/en/<slug>.md`

## 文件

- `SKILL.md`：核心使用规范、心智模型、任务到页面的映射。
- `references/index.md`：67 篇文档的分组索引。
- `references/recipes.md`：常见任务的检索与落地步骤。

## 重新生成索引

文档列表变化后，在文档仓库根目录运行：

```shell
npm run skill:index
```
