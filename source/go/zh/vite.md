# 资源打包（Vite）

- [简介](#introduction)
- [运行 Vite](#running-vite)
- [加载脚本与样式](#loading-your-scripts-and-styles)
- [处理静态资源](#processing-static-assets)
    - [在 JavaScript 和 CSS 中](#in-javascript-and-css)
    - [在视图中](#in-views)
- [环境变量](#environment-variables)
- [内容安全策略](#content-security-policy)
    - [子资源完整性](#subresource-integrity)
- [测试中的 Vite](#vite-in-tests)

<a name="introduction"></a>
## 简介

[Vite](https://vite.dev) 是一个前端构建工具。浏览器无法直接运行你编写的 TypeScript、JSX 或 Tailwind CSS，因此必须有工具把你的源文件转换成普通的 JavaScript 和 CSS。开发时，Vite 即时完成转换，并在你保存时更新已打开的页面。生产环境中，Vite 会把资源打包成文件名随内容变化而变化的文件，因此访问者的浏览器不会保留过期的副本。

[新应用](/go/docs/installation)已经为 React、TypeScript、Tailwind CSS 和 [Inertia](/go/docs/inertia) 配置好 Vite。你的脚本位于 `resources/js`，样式位于 `resources/css`，`vite.config.ts` 配置 Laravel 的 Vite 插件。Laravel 会读取 Vite 构建的结果，因此你的视图在开发和生产环境中都能加载正确的文件，无需任何修改。

<a name="running-vite"></a>
## 运行 Vite

开发应用时，请运行 `laravel dev`。它会在应用旁边启动 Vite 的开发服务器，Vite 会监视 `resources` 目录，因此你对脚本和样式的修改会立刻出现在浏览器中。当你保存视图或用新代码重启应用时，Laravel 也会刷新页面。要了解更多，请参阅安装指南的[运行应用](/go/docs/installation#running-the-application)一节。如果你更想单独运行 Vite，请运行 `npm run dev:vite`。

部署之前，请为生产环境构建资源：

```shell
npm run build
```

Vite 会把构建结果写入 `public/build`。构建包含一个清单，把每个源文件（例如 `resources/js/app.tsx`）映射到它的带版本副本，Laravel 在视图加载资源时读取该清单。在[调试模式](/go/docs/errors#debug-mode)之外，Laravel 只读取一次清单，因此重新构建后请重启应用。

<a name="loading-your-scripts-and-styles"></a>
## 加载脚本与样式

Vite 从入口文件构建资源，入口文件是页面直接加载的文件。每个入口文件导入其余的脚本和样式。新应用有两个入口文件，列在 `vite.config.ts` 中插件的 `input` 选项里：

```ts
laravel({
    input: ['resources/css/app.css', 'resources/js/app.tsx'],
}),
```

要在页面上加载入口文件，请在布局的 `<head>` 中调用 `vite`。开发服务器运行时，`vite` 写出指向该服务器的 `<script>` 和 `<link>` 标签。否则，标签指向你的构建结果，并包含每个脚本导入的 CSS：

```html
<!-- resources/views/layout.html -->

<!DOCTYPE html>
<html lang="en">
    <head>
        {{head}}
        {{viteReactRefresh}}
        {{vite "resources/css/app.css" "resources/js/app.tsx"}}
    </head>
    <body>
        {{block "content" .}}{{end}}
    </body>
</html>
```

`viteReactRefresh` 会启用 React Fast Refresh，它原地更新组件而不丢失状态。它只在开发服务器运行时写出脚本，并且必须放在 `vite` 之前。如果你不使用 React，请省略它。如果你的应用使用 Inertia，它的[根视图](/go/docs/inertia#the-root-view)会用同样的两个辅助函数加载脚本。

> [!NOTE]
> 在你运行 `npm run build` 或启动开发服务器之前，`vite` 会用一条 HTML 注释代替标签，并记录一条警告。如果页面没有任何样式，请检查你是否已经构建了资源。

<a name="processing-static-assets"></a>
## 处理静态资源

图片和字体也会不时变化，而带版本的文件名让浏览器可以永久缓存每个版本。你的脚本、样式或视图通过 Vite 引用的每个文件，Vite 都会为其添加版本号。`public` 中通过绝对路径链接的文件（例如 `/favicon.ico`）会跳过 Vite，Laravel 会按原样提供该文件。

<a name="in-javascript-and-css"></a>
### 在 JavaScript 和 CSS 中

当你在脚本中导入图片，或者在 CSS 中通过相对路径引用图片时，Vite 会把带版本的副本放入构建中。例如，页面组件可能从 `resources/images` 导入 Laravel 标志：

```tsx
import laravel from '../../images/laravel.svg';

export default function Welcome() {
    return <img src={laravel} alt="Laravel" />;
}
```

相对路径从包含它的文件开始计算，因此 `resources/js/pages` 中文件的 `../../images` 指向 `resources/images`。

<a name="in-views"></a>
### 在视图中

视图也可能需要带版本的文件，例如布局中的标志。视图无法像脚本那样导入文件，因此请用插件的 `assets` 选项告诉 Vite 你的视图使用了哪些文件：

```ts
laravel({
    input: ['resources/css/app.css', 'resources/js/app.tsx'],
    assets: ['resources/images/**', 'resources/fonts/**'],
}),
```

下一次 `npm run build` 会为这些文件添加版本。在视图中，`viteAsset` 会根据文件在应用中的路径返回其 URL：

```html
<img src="{{viteAsset "resources/images/logo.png"}}" alt="Acme">
```

开发服务器运行时，`viteAsset` 返回该文件在服务器上的 URL。如果构建中没有该文件（例如文件不在 `assets` 中，或者是在上次构建之后添加的），渲染会失败，并在错误中指出该文件。`viteAsset` 不需要请求，因此它也能在[邮件视图](/go/docs/mail#mail-views)和任务渲染的视图中使用。

<a name="environment-variables"></a>
## 环境变量

脚本有时需要环境中的设置，例如错误跟踪器的公钥。Vite 也会读取你的 `.env` 文件，并把名称以 `VITE_` 开头的变量传给你的脚本：

```ini
VITE_SENTRY_DSN=https://4f2a9c1b@o1.ingest.sentry.io/7
```

脚本从 `import.meta.env` 读取每个变量：

```ts
const dsn = import.meta.env.VITE_SENTRY_DSN;
```

> [!WARNING]
> 每个 `VITE_` 变量最终都会出现在浏览器下载的 JavaScript 中，因此绝不要在其中放任何机密信息。

<a name="content-security-policy"></a>
## 内容安全策略

[内容安全策略](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CSP)告诉浏览器页面可以运行哪些脚本。例如，如果攻击者把 `<script>` 标签塞进评论或个人资料，浏览器会拒绝运行它。严格的策略只允许携带响应 nonce 的标签，nonce 是一个每次请求都会变化的随机值。

要为每个请求提供 nonce，请编写一个中间件，用 `crypto/rand` 的 `rand.Text` 生成它，传给 `vite.WithCSPNonce`，并在响应的 `Content-Security-Policy` 头中允许同一个 nonce：

```go
package security

import (
	"crypto/rand"

	"go.laravel.com/vite"
	"go.laravel.com/web"
)

// ContentSecurityPolicy lets each page run only the scripts that carry
// the request's nonce.
type ContentSecurityPolicy struct{}

func (ContentSecurityPolicy) Handle(r *web.Request, next web.Next) *web.Response {
	nonce := rand.Text()

	res := next(r.WithContext(vite.WithCSPNonce(r.Context(), nonce)))

	return res.WithHeader(
		"Content-Security-Policy",
		"script-src 'nonce-"+nonce+"' 'strict-dynamic'; object-src 'none'; base-uri 'none'",
	)
}
```

然后在 `bootstrap/app.go` 的 `Middleware` 选项中把 `security.ContentSecurityPolicy` 加入你的[全局中间件](/go/docs/middleware#global-middleware)：

```go
Middleware: func(m *laravel.Middleware, cfg *config.Config) {
	m.Global.Append(security.ContentSecurityPolicy{})
},
```

`vite` 和 `viteReactRefresh` 写出的标签现在会携带 nonce，例如 `<script type="module" src="/build/assets/app-4f2a.js" nonce="...">`，因此你的页面和 Inertia 根视图可以继续加载脚本。借助 `'strict-dynamic'`，浏览器还会运行入口文件导入的脚本。

你在视图中编写的脚本也需要 nonce，例如布局中在页面绘制之前应用访客深色主题的脚本。`cspNonce` 会在任何视图中返回请求的 nonce：

```html
<script nonce="{{cspNonce}}">
    document.documentElement.classList.toggle('dark', localStorage.theme === 'dark');
</script>
```

在处理器或中间件中，`vite.CSPNonce(r)` 返回同一个 nonce。

<a name="subresource-integrity"></a>
### 子资源完整性

[子资源完整性](https://developer.mozilla.org/en-US/docs/Web/Security/Subresource_Integrity)让浏览器检查它加载的每个脚本和样式表都是你的构建生成的文件。如果有人改动了服务器上或传输途中的文件副本，浏览器会拒绝运行它。Vite 的清单不包含浏览器检查的哈希，但 `vite-plugin-manifest-sri` 插件会添加它们。安装该插件：

```shell
npm install --save-dev vite-plugin-manifest-sri
```

然后在 `vite.config.ts` 中添加该插件：

```ts
import manifestSRI from 'vite-plugin-manifest-sri';

export default defineConfig({
    plugins: [
        laravel({
            // ...
        }),
        manifestSRI(),
    ],
});
```

下一次 `npm run build` 之后，`vite` 写出的每个标签都会携带其文件的 `integrity` 属性，例如 `<script type="module" src="/build/assets/app-4f2a.js" integrity="sha384-...">`。开发服务器运行时，标签没有 `integrity` 属性，因为你保存时服务器上的文件会变化。

<a name="vite-in-tests"></a>
## 测试中的 Vite

你的测试不需要构建资源。没有构建时，`vite` 会写出它的 HTML 注释，`viteAsset` 返回空 URL，因此页面仍然可以渲染，断言也仍然能看到它们的内容。发生这种情况时，两个辅助函数都会记录一条警告。

如果你已经构建了资源，辅助函数的行为与生产环境相同。因此当页面的 `viteAsset` 路径不在构建中时，页面在你的测试中也会渲染失败，从而在访客看到损坏的图片之前发现路径中的拼写错误。
