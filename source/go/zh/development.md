# 开发

- [简介](#introduction)
- [在本地运行应用](#running-your-application-locally)
    - [WebSocket](#websockets)
    - [验证命令](#verification-commands)
- [使用 AI 智能体开发](#developing-with-ai-agents)
    - [项目指令与技能](#project-instructions-and-skills)
    - [与版本匹配的框架文档](#version-matched-framework-documentation)
    - [使用云端智能体开发](#developing-with-cloud-agents)

<a name="introduction"></a>
## 简介

Laravel for Go 应用的日常工作围绕几个工具展开：`laravel dev` 用于同时运行服务器、队列工作进程和 Vite，Go 工具链用于构建和测试后端，还有能与你并肩实现和验证功能的 AI 编码智能体。

本指南介绍本地开发工作流，以及如何充分利用每个新应用都内置的智能体指令、技能和云端智能体工作流。

<a name="running-your-application-locally"></a>
## 在本地运行应用

在本地开发应用时，你通常希望 Web 服务器、队列工作进程和 Vite 的资源服务器同时运行。用 `laravel dev` 一次性启动这三者：

```shell
laravel dev
```

`laravel dev` 运行期间，保存 `.go` 文件、`go.mod`、`go.sum` 或 `.env` 会重新构建并重启服务器与队列工作进程，服务器就绪后还会刷新浏览器。`resources/` 中的前端修改会通过 Vite 热重载，`resources/views/` 中的模板修改会自动刷新页面。

如果你想单独运行某个进程，比如在手动重启服务器的同时保持 Vite 运行，请使用 `package.json` 中的各个脚本：

```shell
npm run dev:server
npm run dev:queue
npm run dev:vite
```

你可以从项目内任意目录通过 `laravel` CLI 运行应用的[控制台命令](/go/docs/console)，例如 `laravel migrate` 或 `laravel route:list`。在未安装 `laravel` CLI 的环境中，可以改用 Go 运行命令：

```shell
go run . route:list
```

<a name="websockets"></a>
### WebSocket

如果你的应用通过 WebSocket 广播事件，请另开一个终端，在 `laravel dev` 旁边运行本地的 Reverb 服务器：

```shell
laravel reverb:start
```

要了解更多关于配置本地服务器的内容，请参阅 [WebSocket 指南](/go/docs/websockets)。

<a name="verification-commands"></a>
### 验证命令

在提交 pull request 或交付改动之前，请运行测试套件、Go 检查和前端检查，尽早发现错误：

```shell
go test ./...
gofmt -w .
go vet ./...
npm run types:check
npm run check
```

如果你想在迭代时只关注某个包或某个测试，可以给 Go 传入包路径和 `-run` 过滤器，例如 `go test ./tests/feature -run TestPosts`。当 Go 文件没有变化时，Go 会缓存通过的测试结果，因此在你修改了 `.env`、环境变量或外部状态之后，如果想强制所有测试重新运行，请传入 `-count=1`：

```shell
go test -count=1 ./...
```

要自动修复前端的 lint 和格式问题，请运行 `npm run check:fix`。要了解更多关于编写功能测试和配置测试数据库的内容，请参阅[测试指南](/go/docs/testing)。

<a name="developing-with-ai-agents"></a>
## 使用 AI 智能体开发

Laravel 可预测的包结构、显式的装配方式以及快速的测试反馈循环，为 AI 编码智能体提供了编写地道代码所需的上下文。每个新 Laravel 应用都包含项目指令和专门的智能体技能，用来告诉智能体包应该放在哪里、应用如何测试，以及到哪里阅读与你所安装框架版本完全对应的文档。

<a name="project-instructions-and-skills"></a>
### 项目指令与技能

在每个新应用的根目录，你都会找到两个指令文件和一个 `.agents/skills/` 目录：

- `AGENTS.md` 为编码智能体提供应用布局、验证命令和约定的简明概览，包括面向资源的处理器包、测试实践，以及新包应该放在哪里。
- `CLAUDE.md` 通过 `@AGENTS.md` 导入前者，因此寻找任一文件的工具读到的都是同一套指令。
- `.agents/skills/` 包含七个 [Agent Skills](https://agentskills.io)，智能体会在处理应用的特定领域时按需加载：
    - `writing-laravel-go-apps` 帮助智能体定位已安装的框架文档、按领域组织包、编写精简的 CRUD 处理器包和子资源、在 `actions/` 中提取可复用的 action 函数，并遵循 Laravel for Go 的惯用写法。
    - `database-and-models` 涵盖模型结构体、关联标签与预加载、在 `migrations.All` 中注册的只向前迁移、框架表辅助函数，以及 `database/factories/` 中的工厂。
    - `validation-and-input` 涵盖类型化的请求体验证（`r.Validate` 和 `r.Bind`）、查询结构体（`r.Query` 和 `r.QueryInto`）、配合 `rule.Field` 使用的 `validation.For`、`model.Unique`/`model.Exists` 以及自定义规则。
    - `auth-and-authorization` 涵盖 `auth.Session[models.User]`、`models.CurrentUser`、具名认证路由、`auth.Ability` 策略函数以及 `auth.Authorize` 校验。
    - `queues-and-workflows` 涵盖如何在后台任务、队列任务、持久化工作流和事件/监听器之间做选择，在 `jobs.All`/`workflows.All`/`listeners.All` 中显式注册，确定性的工作流步骤，以及轻量的调度回调。
    - `testing-laravel-go-apps` 引导智能体在 `tests/feature/` 下编写 HTTP 功能测试，使用 `laraveltest.RefreshDatabase` 和工厂、伪造子系统，并用 `client.Context()` 直接测试任务、监听器和调度逻辑。
    - `inertia-frontend` 引导智能体构建 Inertia v3、React、TypeScript 和 Tailwind CSS v4 的页面、表单、共享 props 以及 Vite Plus 资源。

随着应用成长，请持续更新 `AGENTS.md` 和 `.agents/skills/`。补充你的领域术语、`services/services.go` 中的自定义服务以及内部约定，让每次智能体会话都遵循你团队的模式。

<a name="version-matched-framework-documentation"></a>
### 与版本匹配的框架文档

由于 Laravel for Go 演进很快，依赖训练数据记忆或网络搜索的 AI 智能体可能会猜出过时的签名，或混淆其他框架的 API。为避免这种情况，`go.laravel.com` 模块内置了与你应用所依赖版本完全对应的完整 Markdown 指南。

`writing-laravel-go-apps` 技能包含一个小辅助脚本，它会根据当前的 `go.mod` 打印出已安装文档目录的路径：

```shell
.agents/skills/writing-laravel-go-apps/scripts/docs-path.sh
```

智能体运行该脚本，阅读 `<docs>/documentation.md`，并在写代码之前打开与当前功能对应的那份指南。你也可以随时运行这个脚本，搜索或浏览与应用已安装版本匹配的离线指南。

<a name="developing-with-cloud-agents"></a>
### 使用云端智能体开发

除了本地开发之外，Laravel for Go 也非常适合配合云端编码智能体使用，例如 [Amp](https://ampcode.com)、[Cursor](https://cursor.com) 和 [Devin](https://devin.ai)。并行运行多个云端智能体，可以让你推进功能、重构和 bug 修复的速度远超一次只在一个分支上串行工作：

- **跨功能并行推进。** 你可以同时把互不相关的任务分配给不同的云端智能体，例如新增一个资源端点、编写一个后台任务、更新一个 Inertia 页面，然后在它们完成时逐一审查 pull request。
- **审查之前先做快速验证。** Go 的快速编译、`go vet`、TypeScript 的类型检查器以及 Laravel 的隔离数据库功能测试，为远程智能体提供了清晰、客观的反馈。配合 `AGENTS.md`、`.agents/skills/` 和内置的版本匹配文档，云端智能体可以实现功能、运行 `go test ./...` 和 `npm run check`、自行修复问题，并提交一个随时可审查的 pull request。
- **每个 pull request 都能在线审查。** 当你把应用托管在 [Laravel Cloud](/go/docs/deployment#deploying-to-laravel-cloud) 上时，预览环境会自动构建并部署每个 pull request。你可以在合并之前，用实时预览 URL 在真实浏览器中测试智能体的工作，甚至无需在本地检出该分支。

要充分发挥并行云端智能体的作用，请使用 [`RefreshDatabase`](/go/docs/testing#refreshing-the-database) 和子系统伪造让测试保持快速、自包含；随着架构演进持续更新 `AGENTS.md`；并把功能拆分成清晰、独立、智能体能够端到端验证的任务。
