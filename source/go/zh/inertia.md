# Inertia

- [简介](#introduction)
- [Inertia 中间件](#the-inertia-middleware)
- [根视图](#the-root-view)
    - [使用其他根视图](#using-another-root-view)
- [渲染页面](#rendering-pages)
    - [Props](#props)
    - [延迟 props](#deferred-props)
    - [可见时加载](#load-when-visible)
    - [惰性及其他 props](#lazy-deferred-and-other-props)
- [共享数据](#shared-data)
- [链接与预取](#links-and-prefetching)
    - [预取](#prefetching)
- [表单](#forms)
    - [验证错误](#validation-errors)
    - [闪存数据](#flash-data)
    - [重定向](#redirects)
- [轮询](#polling)
- [实时 props](#live-props)
    - [配置客户端](#set-up-the-client)
    - [监听单个频道](#listen-on-one-channel)
    - [限制刷新频率](#throttle-refreshes)
    - [广播新值](#broadcast-new-values)
- [错误页面](#error-pages)
    - [把错误渲染为页面](#rendering-an-error-as-a-page)
    - [过期的页面](#expired-pages)
- [历史记录加密](#history-encryption)
- [资源版本控制](#asset-versioning)
- [服务端渲染](#server-side-rendering)
- [测试页面](#testing-pages)
    - [作用域断言](#scoping-assertions)
    - [测试局部重载](#testing-partial-reloads)

<a name="introduction"></a>
## 简介

构建单页应用通常意味着维护两个独立的应用：服务端的 JSON API，以及管理路由和数据获取的前端客户端。[Inertia](https://inertiajs.com) 让你可以跳过 API。你像为服务端渲染的[视图](/go/docs/views)那样定义路由和处理器，每个处理器渲染一个 React、Vue 或 Svelte 页面组件，并传入它需要的 props。

例如，`handlers/posts/posts.go` 中的一个处理器加载一篇文章并把它传给 `Posts/Show` 组件：

```go
package posts

import (
	"go.laravel.com/inertia"
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
)

func Show(r *web.Request) *web.Response {
	post, err := model.FromRoute[models.Post](r, "post")
	if err != nil {
		return web.Fail(err)
	}

	return inertia.Render("Posts/Show", inertia.Props{"post": post})
}
```

`resources/js/pages/Posts/Show.tsx` 中的 React 组件直接以 prop 的形式接收 `post`：

```tsx
type Post = {
    id: number;
    title: string;
    body: string;
};

export default function Show({ post }: { post: Post }) {
    return (
        <article>
            <h1>{post.title}</h1>
            <p>{post.body}</p>
        </article>
    );
}
```

Laravel 在 `inertia` 包中内置了对 Inertia 的支持。[新应用](/go/docs/installation)已配置好 React、TypeScript、Tailwind 和 [Vite](/go/docs/vite)，并为你添加了 Inertia 中间件，因此你可以立即开始[渲染页面](#rendering-pages)。

> [!NOTE]
> 本指南介绍 Inertia 如何与 Laravel 集成及其最常见的功能。关于持久布局、手动访问、滚动管理以及 Vue 或 Svelte 适配器等客户端功能的完整细节，请参阅 [Inertia 文档](https://inertiajs.com/docs/v3)。

<a name="the-inertia-middleware"></a>
## Inertia 中间件

你通过 `inertia.Middleware` 的字段配置 Inertia，新应用会在 `bootstrap/app.go` 中把它追加到 `web` [中间件组](/go/docs/middleware)，位于[认证](/go/docs/authentication)中间件之后。每个字段都是可选的，因此只需设置你需要的。默认情况下，新应用会与每个页面共享应用的名称和会话的 `status` 值，并使用 `Error` 页面组件渲染错误：

```go
package bootstrap

import (
	laravel "go.laravel.com"
	"go.laravel.com/auth"
	"go.laravel.com/config"
	"go.laravel.com/inertia"
	"go.laravel.com/web"

	"app/models"
	"app/resources"
)

func Options() laravel.Options {
	return laravel.Options{
		// ...
		Views: resources.Views,
		Middleware: func(m *laravel.Middleware, cfg *config.Config) {
			m.Web.Append(auth.Session[models.User]{})
			m.Web.Append(inertia.Middleware{
				Share:     share,
				ErrorPage: "Error",
			})
		},
	}
}

func share(r *web.Request) (inertia.Props, error) {
	return inertia.Props{
		"name":   config.From(r).App.Name,
		"status": r.Session().Get("status"),
	}, nil
}
```

`inertia.Middleware` 的其他字段用于自定义[根视图](#using-another-root-view)和[资源版本](#asset-versioning)，并为每个页面开启[历史记录加密](#history-encryption)。`AllErrors` 会发送字段的[每条验证消息](#validation-errors)，而不仅是第一条。如果你的 `createInertiaApp` 调用把页面挂载在 `app` 以外的元素中，请把 `RootID` 设为相同的 `id`。

Inertia 只在运行 `inertia.Middleware` 的路由上工作。在 `web` 组之外的路由（例如 `routes/api.go` 中的路由）上调用 `inertia.Render` 会返回服务器错误。

<a name="the-root-view"></a>
## 根视图

用户首次访问你的应用时会收到一个完整的 HTML 文档，称为根视图，它引导你的前端并挂载页面。后续访问只获取下一页的 JSON 数据。默认情况下，根视图是 `resources/views/app.html`：

```html
<!DOCTYPE html>
<html lang="en">
    <head>
        <meta charset="utf-8">
        {{viteReactRefresh}}
        {{vite "resources/js/app.tsx" (print "resources/js/pages/" .Component ".tsx")}}
        {{.Head}}
    </head>
    <body>
        {{.Body}}
    </body>
</html>
```

根视图的数据是一个 `inertia.Root`，包含以下字段：

| 根视图中的写法 | 渲染内容 |
| --- | --- |
| `{{.Body}}` | Inertia 挂载页面的根元素。 |
| `{{.Head}}` | 页面的 [head 元数据](/go/docs/head#in-inertia-pages)，后跟[服务端渲染](#server-side-rendering)返回的任何其他 head 标签。 |
| `{{.Component}}` | 页面组件的名称，例如 `Users/Show`。 |
| `{{.Props}}`、`{{.URL}}`、`{{.Version}}` | 页面的 props、URL 和[资源版本](#asset-versioning)。 |
| `{{.Data}}` | 处理器用 `inertia.ViewData` 传入的数据，如下所示。 |

根视图是一个标准的[视图](/go/docs/views)，因此它可以调用 [Laravel 的任何辅助函数](/go/docs/templates#laravels-helpers)（例如 `vite`），也可以使用布局。有时根视图需要页面组件不需要的值，例如为深色主题在 `<html>` 元素上添加 class。要在单次响应中只把数据传给根视图而不作为 Inertia prop 发送，请在渲染之前调用 `inertia.ViewData`：

```go
func Dashboard(r *web.Request) *web.Response {
	inertia.ViewData(r, "theme", "dark")

	return inertia.Render("Dashboard")
}
```

根视图从 `.Data` 读取值，例如 `<html lang="en" class="{{.Data.theme}}">`。Inertia 访问收到的是不含根视图的 JSON 页面，因此只有整页加载才会使用 `.Data`。

在[调试模式](/go/docs/errors#debug-mode)之外，Laravel 会在启动时读取一次 Vite 构建，因此重新构建前端资源后请重启应用。

<a name="using-another-root-view"></a>
### 使用其他根视图

要把其他模板渲染为根视图，请把 `inertia.Middleware` 的 `RootView` 字段设为该视图的名称：

```go
m.Web.Append(inertia.Middleware{
	RootView:  "layouts.inertia",
	Share:     share,
	ErrorPage: "Error",
})
```

<a name="rendering-pages"></a>
## 渲染页面

要从处理器渲染 Inertia 页面，请返回 `inertia.Render`，传入页面组件的名称和它的 props：

```go
package users

import (
	"go.laravel.com/inertia"
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
)

func Show(r *web.Request) *web.Response {
	user, err := model.FromRoute[models.User](r, "user")
	if err != nil {
		return web.Fail(err)
	}

	return inertia.Render("Users/Show", inertia.Props{"user": user})
}
```

页面组件位于 `resources/js/pages`，因此 `Users/Show` 会渲染 `resources/js/pages/Users/Show.tsx`。

如果页面除了[共享数据](#shared-data)之外不需要任何 props，可以省略 props 参数：

```go
return inertia.Render("Dashboard")
```

对于希望在编译时对 props 进行类型检查的页面，请定义一个带 `json` 标签和 `Component() string` 方法（满足 `inertia.Page`）的结构体，然后返回 `inertia.RenderPage`。结构体字段可以保存普通值，也可以保存 `*inertia.Prop` 包装器，例如 [`inertia.Defer`](#deferred-props)、[`inertia.Lazy`](#lazy-deferred-and-other-props) 或 [`inertia.Optional`](#load-when-visible)：

```go
type ShowUserPage struct {
	User     models.User   `json:"user"`
	CanEdit  bool          `json:"canEdit"`
	Posts    *inertia.Prop `json:"posts"`
	Activity *inertia.Prop `json:"activity"`
}

func (ShowUserPage) Component() string { return "Users/Show" }

func Show(r *web.Request) *web.Response {
	user, err := model.FromRoute[models.User](r, "user")
	if err != nil {
		return web.Fail(err)
	}

	posts := model.Query[models.Post]().
		WhereEq("user_id", user.ID).
		Latest("created_at")

	activity := model.Query[models.Activity]().
		WhereEq("user_id", user.ID).
		Latest("created_at")

	return inertia.RenderPage(ShowUserPage{
		User:     user,
		CanEdit:  true,
		Posts:    inertia.Defer(posts.Get),
		Activity: inertia.Lazy(activity.Get),
	})
}
```

如果页面根本不需要处理器逻辑，请在 `routes/web.go` 中用 [`route.Inertia`](/go/docs/routing#view-and-inertia-routes) 直接注册它，给出 URI 和组件名称：

```go
route.Inertia("/about", "About")
```

<a name="props"></a>
### Props

`inertia.Props` 是从每个 prop 名称到其值的映射，值可以是任何能编码为 JSON 的内容，例如模型。要设置嵌套 prop，请用点写它的键，因此 `"auth.permissions"` 会成为 `auth` 中的 `permissions`：

```go
return inertia.Render("Users/Show", inertia.Props{
	"user":             user,
	"canEdit":          true,
	"auth.permissions": []string{"users.edit"},
})
```

键会保留你书写时的确切大小写，它们也是组件读取的名称，因此请按前端期望的方式命名 props，通常是 camelCase。

要只在某些情况下包含某个 prop，请在渲染之前把它添加到 `if` 中的映射里：

```go
props := inertia.Props{"user": user}
if user.EmailVerifiedAt == nil {
	props["verificationNotice"] = "Please verify your email address."
}

return inertia.Render("Users/Show", props)
```

你没有添加的 prop 会被完全省略，而不是作为 `null` 发送；这与 nil 指针不同，页面会把 nil 指针接收为 `null`。

每个 prop 都会发送到浏览器，任何检查页面的人都能看到。只发送页面需要的内容，并用 `json:"-"` 把结构体的私有字段排除在 JSON 之外，正如新应用中的 `User` 模型对密码和记住令牌所做的那样。

JavaScript 只能精确表示不超过 `9007199254740991` 的整数，因此浏览器会对更大的整数（例如来自其他系统的 64 位 ID）进行舍入，用它构建的链接会指向错误的记录。如果你的 props 包含这类整数，请在 `inertia.Middleware` 上设置 `PreserveBigIntegers: true`，或者在单个页面的处理器中调用 `inertia.PreserveBigIntegers(r)`。如果全局启用了 `PreserveBigIntegers`，可以调用 `inertia.PreserveBigIntegers(r, false)` 为特定页面关闭它。随后 Inertia 的客户端会把其中每个整数接收为 [`BigInt`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/BigInt)，因此请在组件中把该 prop 的类型写为 `bigint`。

<a name="deferred-props"></a>
### 延迟 props

当页面包含不应拖延首次渲染的昂贵数据时（例如用户的文章或仪表盘分析），请用 `inertia.Defer` 包装它。Inertia 会在第一个响应中省略该 prop，并在页面挂载后立即通过后台请求自动获取它：

```go
package users

import (
	"go.laravel.com/inertia"
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
)

func Show(r *web.Request) *web.Response {
	user, err := model.FromRoute[models.User](r, "user")
	if err != nil {
		return web.Fail(err)
	}

	posts := model.Query[models.Post]().WhereEq("user_id", user.ID).Latest("created_at")

	return inertia.Render("Users/Show", inertia.Props{
		"user":  user,
		"posts": inertia.Defer(posts.Get),
	})
}
```

prop 函数接收 `context.Context` 并返回一个值和一个错误，因此你可以直接传入查询的 `Get` 方法。对于其他工作，请传入函数字面量，例如 `inertia.Defer(func(ctx context.Context) (int, error) { ... })`。Laravel 会在你的处理器返回后、页面渲染时运行 prop 函数，并把请求的上下文传给它们。

在前端，请把延迟内容包在 Inertia 的 `<Deferred>` 组件中，并传入一个 `fallback` 元素，在 prop 加载期间显示：

```tsx
import { Deferred } from '@inertiajs/react';

type User = { id: number; name: string };
type Post = { id: number; title: string };

export default function Show({ user, posts }: { user: User; posts?: Post[] }) {
    return (
        <div>
            <h1>{user.name}</h1>

            <Deferred data="posts" fallback={<div>Loading posts...</div>}>
                <ul>
                    {posts?.map((post) => (
                        <li key={post.id}>{post.title}</li>
                    ))}
                </ul>
            </Deferred>
        </div>
    );
}
```

默认情况下，页面上的所有延迟 prop 会在一个后续请求中一起获取。要在单独的并行请求中获取较慢的 prop，请把组名作为第二个参数传给 `inertia.Defer`。如果 prop 函数返回错误，页面会失败，就像你的处理器把错误传给了 `web.Fail` 一样。你可以链式调用 `.Rescue()`，这样失败的 prop 会被报告并省略，而请求中的其他 prop 仍会加载：

```go
"posts": inertia.Defer(posts.Get, "posts").Rescue(),
```

<a name="load-when-visible"></a>
### 可见时加载

有时页面靠下的部分（例如评论或相关条目）只有在用户真正滚动到那里时才需要加载。请在服务端用 `inertia.Optional`，在前端配合 Inertia 的 `<WhenVisible>` 组件：

```go
func Show(r *web.Request) *web.Response {
	post, err := model.FromRoute[models.Post](r, "post")
	if err != nil {
		return web.Fail(err)
	}

	comments := model.Query[models.Comment]().WhereEq("post_id", post.ID)

	return inertia.Render("Posts/Show", inertia.Props{
		"post":     post,
		"comments": inertia.Optional(comments.Get),
	})
}
```

在前端，`<WhenVisible>` 会用 `IntersectionObserver` 监视该元素，并在它进入视口时通过局部重载请求 `comments` prop：

```tsx
import { WhenVisible } from '@inertiajs/react';

export default function Show({ post, comments }: { post: Post; comments?: Comment[] }) {
    return (
        <article>
            <h1>{post.title}</h1>
            <p>{post.body}</p>

            <WhenVisible data="comments" fallback={<div>Loading comments...</div>}>
                <ul>
                    {comments?.map((comment) => (
                        <li key={comment.id}>{comment.body}</li>
                    ))}
                </ul>
            </WhenVisible>
        </article>
    );
}
```

你可以传入以像素为单位的 `buffer` prop，例如 `buffer={500}`，在用户滚动到元素之前就开始加载数据。

<a name="lazy-deferred-and-other-props"></a>
### 惰性及其他 props

除了延迟 props，Inertia 还提供了控制每个 prop 何时求值以及客户端在局部重载期间如何更新它的 prop 类型，例如用户更改筛选条件时的 `router.reload({ only: ['posts'] })`：

| Prop | 行为 |
| --- | --- |
| `inertia.Lazy(fn)` | 只在响应包含该 prop 时求值。`inertia.Props` 中的普通函数也是惰性的。 |
| `inertia.Optional(fn)` | 只在局部重载明确请求它时发送。 |
| `inertia.Always(value)` | 包含在每个响应中，即使是未请求它的局部重载。 |
| `inertia.Merge(value)` | 在客户端追加到现有的 prop 值上，例如「加载更多」列表。链式调用 `.Prepend()` 把新元素放在前面，`.MatchOn("id")` 替换页面已有的条目，或 `.AppendAt("data")` 只合并[分页器](/go/docs/pagination)中的列表。`inertia.DeepMerge(value)` 会在每一层合并。 |
| `inertia.Once(value)` | 解析一次并在客户端缓存。链式调用 `.For(24 * time.Hour)` 在一段时间后过期，`.Until(t)` 在 `time.Time` 时过期，或 `.Fresh(condition)` 在条件为真时强制刷新。 |
| `inertia.Scroll(fn)` | 为 Inertia 的 `<InfiniteScroll>` 组件包装一个[分页器](/go/docs/pagination#infinite-scroll)。 |

你可以把这些与方法调用组合，因此 `inertia.Defer(fn).Merge()` 是一个会合并的延迟 prop。

<a name="shared-data"></a>
## 共享数据

有些数据属于每个页面，例如导航栏中显示的已登录用户。与其从每个处理器传入，不如从 `inertia.Middleware` 的 `Share` 函数返回它，这样每个页面都会连同自己的 props 一起收到它。`Share` 除了 props 还返回错误，因此它可以查询数据库，它返回的错误会使请求失败，就像处理器返回的错误一样。页面自己的 prop 会替换同名的共享 prop。请保持共享数据精简，因为每个 Inertia 响应都会携带它。

要把已登录用户共享给每个页面，请用 [`models.CurrentUser`](/go/docs/authentication#retrieving-the-logged-in-user) 把 `"auth.user"` 添加到 [`bootstrap/app.go`](#the-inertia-middleware) 的 `share` 函数中。访客会收到 `null`：

```go
func share(r *web.Request) (inertia.Props, error) {
	return inertia.Props{
		"name":      config.From(r).App.Name,
		"auth.user": models.CurrentUser(r),
	}, nil
}
```

`Share` 会在每个请求中、你的处理器之前运行。如果某个共享 prop 计算昂贵，或者可能被你的处理器修改（例如存储在会话中的购物车数量），请用 [`inertia.Lazy`](#lazy-deferred-and-other-props) 包装它，让 Inertia 在页面渲染时、你的处理器返回之后求值：

```go
package bootstrap

import (
	"context"

	"go.laravel.com/config"
	"go.laravel.com/inertia"
	"go.laravel.com/web"

	"app/models"
)

func share(r *web.Request) (inertia.Props, error) {
	return inertia.Props{
		"name":      config.From(r).App.Name,
		"auth.user": models.CurrentUser(r),
		"cartCount": inertia.Lazy(func(context.Context) (int, error) {
			cart, _ := r.Session().Value[[]string]("cart")

			return len(cart), nil
		}),
	}, nil
}
```

由于 `Share` 在你的处理器运行之前读取已认证用户，请在用户登录或登出后始终重定向，这样下一个页面才能收到更新后的用户。

有时某个 prop 只属于一组路由，例如 `/teams/{team}` 下路由中的当前团队。与其在 `bootstrap/app.go` 中检查路由，不如从该组的中间件或处理器中调用 `inertia.Share`：

```go
func ShareTeam(r *web.Request, next web.Next) *web.Response {
	team, err := model.FromRoute[models.Team](r, "team")
	if err != nil {
		return web.Fail(err)
	}

	inertia.Share(r, "team", team)

	return next(r)
}
```

用 `inertia.Share` 共享的 props 遵循与 `Middleware.Share` 相同的规则：页面自己的 prop 会替换同名的共享 prop，而 `"auth.can"` 这样的点分键会合并到共享对象中。

<a name="links-and-prefetching"></a>
## 链接与预取

要在页面之间导航而不触发浏览器整页刷新，请用 Inertia 的 `<Link>` 组件代替标准 `<a>` 标签：

```tsx
import { Link } from '@inertiajs/react';

export default function Navigation() {
    return (
        <nav>
            <Link href="/dashboard">Dashboard</Link>
            <Link href="/posts">Posts</Link>
            <Link href="/logout" method="post" as="button">
                Log out
            </Link>
        </nav>
    );
}
```

当链接使用 `GET` 以外的方法（例如 `POST` 或 `DELETE`）时，请传入 `as="button"`，让 Inertia 渲染 `<button>` 元素而不是锚点标签。

<a name="prefetching"></a>
### 预取

要让导航感觉是瞬时的，请给任何 `<Link>` 添加 `prefetch` prop。默认情况下，当用户将鼠标悬停在链接上超过 75 毫秒时，Inertia 会预取目标页面的数据，并短暂缓存响应，因此点击链接会立即渲染：

```tsx
import { Link } from '@inertiajs/react';

<Link href="/dashboard" prefetch>
    Dashboard
</Link>
```

要在链接挂载时就预取页面，而不是等待悬停，请传入 `prefetch="mount"`。你也可以用 `cacheFor` 自定义预取响应的缓存时长：

```tsx
<Link href="/dashboard" prefetch="mount" cacheFor="1m">
    Dashboard
</Link>
```

由于用户可能悬停链接而不点击它，你可以在处理器中检查 [`r.IsPrefetch()`](/go/docs/requests#content-negotiation) 来跳过副作用，例如递增页面浏览计数器：

```go
if !r.IsPrefetch() {
	// Count the view...
}
```

<a name="forms"></a>
## 表单

Inertia 的 `<Form>` 组件和 `useForm` hook 会向你的 Laravel 处理器提交标准 HTTP 请求，而不触发浏览器整页刷新。你的处理器验证输入、保存数据并返回重定向，随后 Inertia 更新页面或显示验证错误。

对于大多数表单，Inertia 的 `<Form>` 组件的工作方式与标准 HTML `<form>` 相同，同时通过渲染 prop 暴露 `errors`、`processing` 和其他状态：

```tsx
import { Form } from '@inertiajs/react';

export default function CreatePost() {
    return (
        <Form action="/posts" method="post">
            {({ errors, processing }) => (
                <>
                    <div>
                        <input type="text" name="title" placeholder="Title" />
                        {errors.title && <p>{errors.title}</p>}
                    </div>

                    <div>
                        <textarea name="body" placeholder="Write your post..." />
                        {errors.body && <p>{errors.body}</p>}
                    </div>

                    <button type="submit" disabled={processing}>
                        {processing ? "Publishing..." : "Publish"}
                    </button>
                </>
            )}
        </Form>
    );
}
```

当你需要以编程方式控制表单状态时（例如动态修改字段或在提交后重置值），请改用 `useForm` hook：

```tsx
import { useForm } from '@inertiajs/react';

export default function CreatePost() {
    const { data, setData, post, processing, errors } = useForm({
        title: "",
        body: "",
    });

    function submit(event: React.FormEvent) {
        event.preventDefault();
        post("/posts");
    }

    return (
        <form onSubmit={submit}>
            <div>
                <input
                    type="text"
                    value={data.title}
                    onChange={(event) => setData("title", event.target.value)}
                />
                {errors.title && <p>{errors.title}</p>}
            </div>

            <div>
                <textarea
                    value={data.body}
                    onChange={(event) => setData("body", event.target.value)}
                />
                {errors.body && <p>{errors.body}</p>}
            </div>

            <button type="submit" disabled={processing}>
                Publish
            </button>
        </form>
    );
}
```

在服务端，你的处理器用 `r.Validate` 验证提交，保存记录，并返回重定向：

```go
package posts

import (
	"go.laravel.com/auth"
	"go.laravel.com/model"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"

	"app/models"
)

type StorePost struct {
	Title string `json:"title"`
	Body  string `json:"body"`
}

func (StorePost) Authorize(r *web.Request) error {
	return auth.Authenticated(r)
}

func (f *StorePost) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Title, rule.Required, rule.Max(255)),
		rule.Field(&f.Body, rule.Required),
	)
}

func Store(r *web.Request) *web.Response {
	form, err := r.Validate[StorePost]()
	if err != nil {
		return web.Fail(err)
	}

	post := models.Post{UserID: models.CurrentUser(r).ID, Title: form.Title, Body: form.Body}
	if err := model.Create(r, &post); err != nil {
		return web.Fail(err)
	}

	return web.RedirectRoute("posts.show", "post", post.ID)
}
```

如果验证失败，Laravel 会重定向回来并在页面上填充 `errors`，因此 `<Form>` 和 `useForm` 会立即显示每个字段的错误，同时保留用户的输入。

> [!NOTE]
> 要了解更多关于文件上传、重置字段、脏状态以及其他客户端表单选项的内容，请参阅 [Inertia 表单文档](https://inertiajs.com/docs/v3/the-basics/forms)。

<a name="validation-errors"></a>
### 验证错误

用 [`r.Validate`](/go/docs/validation) 验证表单提交，并把它的错误传给 `web.Fail`。验证失败时，Laravel 会重定向回来，并用每个字段的第一条消息填充页面的 `errors` prop，例如 `{"title": "The title field is required."}`，因此 Inertia 的表单辅助工具会显示每个字段的错误。

如果你的表单一次显示某个字段的所有问题（例如新密码违反的每条规则），请在 `inertia.Middleware` 上设置 `AllErrors: true`。此时每个字段保存其消息的列表，因此请在页面上把 `errors` 的类型写为字符串列表。

如果你的处理器检测到验证规则未捕获的错误（例如名称已被占用），请返回 [`web.Invalid`](/go/docs/validation#adding-errors-after-validation)，并给出字段及其消息。Laravel 会重定向回来并填充 `errors` prop：

```go
return web.Invalid("name", "This name is already in use.")
```

<a name="flash-data"></a>
### 闪存数据

保存表单后，你经常需要在下一个页面显示 toast 或确认横幅。请调用 `inertia.Flash`，它的工作方式类似于[会话闪存数据](/go/docs/session#flash-data)，但把值放在页面的 `flash` 字段而不是 props 中，因此用户用浏览器的后退按钮导航时消息不会再次出现：

```go
func Store(r *web.Request) *web.Response {
	// Create the user...

	inertia.Flash(r, "toast", "User created!")

	return web.Back()
}
```

闪存的值可以是任何能编码为 JSON 的内容。要把数据闪存到你直接渲染的页面上，请在 `inertia.Render` 之前调用 `inertia.Flash`：

```go
inertia.Flash(r, "toast", "Welcome back!")

return inertia.Render("Users/Index", inertia.Props{"users": users})
```

在 React 布局中，从 `usePage().flash` 读取闪存的值。Inertia 默认把闪存值的类型定为 `unknown`，因此在渲染 `toast` 之前请确认它是字符串：

```tsx
import { usePage } from '@inertiajs/react';
import type { ReactNode } from 'react';

export default function Layout({ children }: { children: ReactNode }) {
    const { toast } = usePage().flash;

    return (
        <main>
            {typeof toast === 'string' && <div role="status">{toast}</div>}
            {children}
        </main>
    );
}
```

<a name="redirects"></a>
### 重定向

像往常一样用 [`web.Redirect`](/go/docs/responses#redirects) 从 Inertia 处理器重定向。在 `PUT`、`PATCH` 或 `DELETE` 请求之后，`inertia.Middleware` 会把 `302` 重定向转换为 `303`，让浏览器用 `GET` 请求跟随重定向。

由于 Inertia 访问无法跟随到其他域名的重定向，在重定向到外部 URL（例如 Stripe 结账页面）或想强制整页刷新时，请返回 `inertia.Location`：

```go
func Billing(r *web.Request) *web.Response {
	return inertia.Location("https://billing.stripe.com/p/session/test_123")
}
```

<a name="polling"></a>
## 轮询

当页面需要按固定间隔保持最新而不设置 WebSocket 时，请使用 Inertia 的 `usePoll` hook。传入以毫秒为单位的轮询间隔，Inertia 会按该计划重新加载页面，并在组件卸载时停止轮询：

```tsx
import { usePoll } from '@inertiajs/react';

export default function Dashboard({ stats }: { stats: Stats }) {
    usePoll(5000);

    return <div>Active users: {stats.activeUsers}</div>;
}
```

要在每次轮询中只刷新特定的 props，请把局部重载选项作为第二个参数传入。你也可以解构 `start` 和 `stop` 来手动控制轮询：

```tsx
import { usePoll } from '@inertiajs/react';

export default function Notifications({ notifications }: { notifications: Notification[] }) {
    const { start, stop } = usePoll(
        5000,
        { only: ["notifications"] },
        { autoStart: false },
    );

    return (
        <div>
            <button onClick={start}>Start polling</button>
            <button onClick={stop}>Stop polling</button>
        </div>
    );
}
```

<a name="live-props"></a>
## 实时 props

有些页面显示的值会在用户查看时变化，例如订单状态或未读通知数。当页面收到匹配的[广播事件](/go/docs/broadcasting)时，实时 prop 会刷新。默认情况下，Inertia 的客户端会为该 prop 触发局部重载，以便从处理器获取最新值。

要让 prop 实时更新，请把事件传给它的 `Live` 方法。该 prop 会监听事件 `BroadcastOn` 返回的每个频道：

```go
package orders

import (
	"context"
	"fmt"

	"go.laravel.com/broadcast"
	"go.laravel.com/inertia"
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
)

type OrderUpdated struct {
	OrderID int64 `json:"order_id"`
}

func (e OrderUpdated) BroadcastOn() []broadcast.Channel {
	return []broadcast.Channel{broadcast.Private(fmt.Sprintf("orders.%d", e.OrderID))}
}

func Show(r *web.Request) *web.Response {
	id, err := r.PathInt("order")
	if err != nil {
		return web.Fail(err)
	}

	return inertia.Render("Orders/Show", inertia.Props{
		"order": inertia.Lazy(func(ctx context.Context) (models.Order, error) {
			return model.Find[models.Order](ctx, id)
		}).Live(OrderUpdated{OrderID: id}),
	})
}
```

在你的应用中，`OrderUpdated` 会和其他事件一起放在 `events` 包中，本页后面的示例也这样假设。`Live` 只读取事件的频道和名称，不会广播事件。要响应多个事件刷新一个 prop，请把每个事件传给 `Live`。实时 props 也可以是 `Defer`、`Optional`、`Once` 或 `Always`，而 `inertia.Live(value, event)` 可以让普通值变为实时，但合并类 props 不能实时。

<a name="set-up-the-client"></a>
### 配置客户端

实时 props 需要 Inertia 的前端客户端 `3.11` 或更高版本，以及传给 `createInertiaApp` 的 `live` 选项的传输层。如果你的应用使用更早的客户端，请先升级：

```shell
npm install @inertiajs/react@^3.11.0 @inertiajs/vite@^3.11.0
```

在 React 中使用 Reverb 时，请[安装并配置 Echo](/go/docs/broadcasting#installing-echo)，然后在 `resources/js/app.tsx` 中传入 `echo()` 传输层：

```js
import { createInertiaApp } from '@inertiajs/react';
import { echo } from '@inertiajs/react/echo';
import { configureEcho } from '@laravel/echo-react';

configureEcho({
    broadcaster: 'reverb',
    namespace: false,
});

createInertiaApp({
    live: echo(),
    // ...
});
```

Inertia 会在用户于页面之间导航时订阅和取消订阅。私有频道和存在频道需要频道授权。要了解更多，请参阅广播指南的[授权订阅](/go/docs/broadcasting#authorizing-subscriptions)一节。

要在本地测试实时 props，请把[广播](/go/docs/broadcasting#configuration)配置为使用 Reverb，并在应用和队列工作进程旁边运行 `laravel reverb:start`。要了解更多关于运行本地服务器的内容，请参阅 [WebSocket 指南](/go/docs/websockets)。

<a name="listen-on-one-channel"></a>
### 监听单个频道

默认情况下，实时 prop 会监听其事件广播的每个频道。如果 `OrderUpdated` 同时在 `orders.42` 和 `orders` 上广播，那么任何订单变化都会刷新该 prop。要只监听某个特定频道，请把频道和事件传给 `LiveOn`。事件的零值就足够了，因为 `LiveOn` 只读取事件的名称：

```go
"orders": inertia.Defer(model.Query[models.Order]().Latest("id").Get).
	LiveOn(broadcast.Private("orders"), events.OrderUpdated{}),
```

<a name="throttle-refreshes"></a>
### 限制刷新频率

默认情况下，Inertia 的客户端最多每秒刷新每个实时 prop 一次。要为特定 prop 更改该间隔，请用时长链式调用 `.Throttle(...)`。客户端会把间隔期间收到的事件合并为一次刷新：

```go
"orders": inertia.Defer(model.Query[models.Order]().Latest("id").Get).
	LiveOn(broadcast.Private("orders"), events.OrderUpdated{}).
	Throttle(5 * time.Second),
```

<a name="broadcast-new-values"></a>
### 广播新值

默认情况下，每个正在监听事件的打开的标签页都会向你的服务器发送局部重载请求，如果仪表盘同时在上千个浏览器中打开，这会造成流量峰值。要在广播载荷中直接推送更新后的 prop 值，请给事件添加 `BroadcastProps` 方法，返回按 prop 名称组织的新值：

```go
type OrderUpdated struct {
	OrderID int64  `json:"order_id"`
	Status  string `json:"status"`
}

func (e OrderUpdated) BroadcastOn() []broadcast.Channel {
	return []broadcast.Channel{broadcast.Private(fmt.Sprintf("orders.%d", e.OrderID))}
}

func (e OrderUpdated) BroadcastProps() any {
	return map[string]any{"order": map[string]any{"id": e.OrderID, "status": e.Status}}
}
```

Inertia 的客户端会直接在浏览器中更新这些 props，而不发出额外的 HTTP 请求。事件没有携带值、但正在监听的 prop 仍会像往常一样通过局部重载刷新。要了解更多关于事件载荷的内容，请参阅广播指南的[自定义广播](/go/docs/broadcasting#custom-broadcasts)一节。

Inertia 的客户端会在每个请求中发送页面的 socket ID，因此使用 [`broadcast.ToOthers`](/go/docs/broadcasting#dispatch-options) 的上下文广播事件时，会跳过触发变更的那个标签页的刷新。

> [!WARNING]
> 频道上的每个订阅者都会收到完全相同的广播载荷。只广播每个订阅者都有权看到的值，并让按用户区分的私有数据通过普通的局部重载刷新。

<a name="error-pages"></a>
## 错误页面

当发生错误或访客请求不存在的 URL 时，你通常希望错误页面与应用布局一致。在 `inertia.Middleware` 的 `ErrorPage` 字段中指定一个页面组件，即可用该 Inertia 组件渲染错误，正如新应用在 [`bootstrap/app.go`](#the-inertia-middleware) 中使用 `ErrorPage: "Error"` 那样：

```go
m.Web.Append(inertia.Middleware{
	Share:     share,
	ErrorPage: "Error",
})
```

`resources/js/pages/Error.tsx` 中的 `Error` 组件会接收你的共享 props 和一个 `error` prop，后者包含错误的 `status` 和要显示的 `message`，例如 `{"status": 404, "message": "Not Found"}`。该消息是状态码的原因短语，但在 `403` 上它是错误的 message，例如策略拒绝时的消息。期望 JSON 的请求仍然会收到 JSON，而[调试模式](/go/docs/errors#debug-mode)下的服务器错误仍然显示调试页面。

在运行 `inertia.Middleware` 的路由上，该组件会取代你的 HTML [错误视图](/go/docs/errors#error-pages)。由于不匹配的 URL 不会运行路由中间件，新应用会在 `routes/web.go` 末尾添加一个[回退路由](/go/docs/routing#fallback-routes)，让 `404` 页面也能通过你的 Inertia `Error` 组件渲染：

```go
route.Fallback(func(*web.Request) *web.Response {
	return web.Abort(http.StatusNotFound)
})
```

<a name="rendering-an-error-as-a-page"></a>
### 把错误渲染为页面

要用专门的 Inertia 页面渲染特定类型的错误（例如带更新账单详情链接的信用卡被拒页面），请给该错误类型添加一个渲染该页面的 [`Respond` 方法](/go/docs/errors#errors-that-build-their-own-response)。Laravel 会发送 `Respond` 构建的响应，而不是渲染你的 `Error` 组件：

```go
type CardDeclined struct {
	Code string
}

func (e *CardDeclined) Error() string {
	return "Your card was declined."
}

func (e *CardDeclined) Respond(r *web.Request) *web.Response {
	return inertia.Render("Billing/CardDeclined", inertia.Props{"code": e.Code}).
		WithStatus(http.StatusPaymentRequired)
}
```

<a name="expired-pages"></a>
### 过期的页面

未通过 [CSRF 防护](/go/docs/csrf#how-laravel-protects-your-application)的请求会收到 `419 Page Expired` 响应。HTTPS 上的现代浏览器会通过来源验证，但在纯 HTTP 或较旧的浏览器上，会话在表单打开期间过期的用户会收到 `419`。由于 CSRF 防护在 `inertia.Middleware` 之前运行，Laravel 会渲染内置的 `419` 页面，Inertia 的客户端会在表单上方的模态框中显示它。

为了获得更流畅的体验，请带着提示把用户重定向回他们的表单。编写下面这样的 `finishError` 函数，并把它设为 `bootstrap/app.go` 中 `Errors` 选项的 [`Respond` 函数](/go/docs/errors#adjusting-every-error-response)，例如 `Errors: web.Errors{Respond: finishError}`：

```go
func finishError(r *web.Request, res *web.Response, err error) *web.Response {
	if res.Status == 419 && r.Header.Get("X-Inertia") != "" {
		return web.Back().
			WithStatus(http.StatusSeeOther).
			With("status", "The page expired. Please try again.")
	}

	return res
}
```

请同时保留 `X-Inertia` 请求头检查和 `303` 状态码：

- 检查 `X-Inertia` 会把重定向限制在 Inertia 访问中，因此 JSON 客户端仍会收到 `419` JSON 响应，跨站表单提交仍会收到错误页面。
- 返回 `303` 会指示浏览器用 `GET` 请求跟随重定向。由于 `inertia.Middleware` 尚未运行，Laravel 还没有为 `PUT`、`PATCH` 或 `DELETE` 请求把 `302` 转换为 `303`，而 `302` 会重复原始的请求方法。

该重定向使用 `With` 把提示存储为[会话闪存数据](/go/docs/session#flash-data)。要显示提示，请在 `share` 函数中从会话读取 `status`。目标页面会把它作为 `props.status` 接收，而不是放在 `flash` 字段中：

```go
func share(r *web.Request) (inertia.Props, error) {
	return inertia.Props{
		// The application's name and user...
		"status": r.Session().Get("status"),
	}, nil
}
```

<a name="history-encryption"></a>
## 历史记录加密

Inertia 会把每个页面的 props 缓存在浏览器的历史状态中，这样后退按钮无需服务器请求就能立即恢复之前的页面。然而，用户登出后，按下后退按钮的人仍可能看到其会话中的私有页面。要防止这种情况，请在 `bootstrap/app.go` 的 `inertia.Middleware` 上设置 `EncryptHistory`：

```go
m.Web.Append(inertia.Middleware{
	Share:          share,
	ErrorPage:      "Error",
	EncryptHistory: true,
})
```

然后在[登出用户](/go/docs/authentication#logging-out)的处理器中调用 `inertia.ClearHistory(r)`。Inertia 会丢弃它的加密密钥，因此浏览器的后退按钮再也无法解密之前访问过的页面。

如果你只想加密特定页面（例如账单页面），请不设置 `EncryptHistory`，并在这些页面的处理器中调用 `inertia.EncryptHistory(r)`：

```go
inertia.EncryptHistory(r)

return inertia.Render("Billing/Invoices", inertia.Props{"invoices": invoices})
```

如果你在 `inertia.Middleware` 上全局启用了 `EncryptHistory`，可以传入 `false` 让单个页面退出加密：

```go
inertia.EncryptHistory(r, false)

return inertia.Render("Pricing")
```

历史记录加密依赖浏览器的 Web Crypto API，它只在 HTTPS 和 `localhost` 上可用。

<a name="asset-versioning"></a>
## 资源版本控制

当你部署新的前端资源时，已经打开应用的用户仍在运行旧的 JavaScript。Inertia 会在他们下次访问时检测到版本不匹配并执行整页刷新，以便他们获取新的资源。

默认情况下，Laravel 通过对 Vite 构建清单做哈希来计算资源版本，因此大多数应用不需要更改它。如果你想提供自己的资源版本（例如发布版本的 Git 提交），请从 `inertia.Middleware` 的 `Version` 函数返回它：

```go
m.Web.Append(inertia.Middleware{
	Share:     share,
	ErrorPage: "Error",
	Version:   func(r *web.Request) string { return os.Getenv("RELEASE") },
})
```

<a name="server-side-rendering"></a>
## 服务端渲染

没有服务端渲染时，访客首次加载页面会收到空的根容器，直到浏览器下载并执行你的 JavaScript 包。服务端渲染（SSR）在服务器上渲染这个初始 HTML，因此浏览器和搜索引擎可以立即收到完整的标记。

SSR 默认禁用。在 `.env` 中启用它：

```ini
INERTIA_SSR=true
```

在本地开发期间，`npm run dev` 运行时 Vite 会按需渲染你的页面。在生产环境中，请用 `npm run build:ssr` 构建 SSR 包，并用 `node bootstrap/ssr/app.js` 在应用旁边运行 SSR 服务器。Laravel 会把每个页面发送到 `http://127.0.0.1:13714` 的 SSR 服务器。如果你的 SSR 服务器运行在其他位置，请把 `INERTIA_SSR_URL` 设置为其地址。

如果 SSR 服务器不可达或页面渲染失败，Laravel 会记录失败并回退到正常的客户端渲染。

> [!NOTE]
> 如果你部署到 [Laravel Cloud](https://laravel.com/cloud)，Cloud 可以为你构建并运行 Inertia SSR 服务器，无需额外的服务器管理。

<a name="testing-pages"></a>
## 测试页面

在 [HTTP 测试](/go/docs/testing)中，请在测试响应上调用 `AssertInertia` 来断言渲染的页面组件，调用 `AssertProp` 来断言其 props：

```go
package feature_test

import (
	"fmt"
	"testing"

	"app/database/factories"
	"app/models"
	"app/tests"
)

func TestTheUserPageShowsTheUser(t *testing.T) {
	client := tests.New(t)

	user := client.Create(factories.User, func(u *models.User) { u.Name = "Taylor" })

	client.Get(fmt.Sprintf("/users/%d", user.ID)).
		AssertOK().
		AssertInertia("Users/Show").
		AssertProp("user.name", "Taylor").
		AssertPropMissing("user.password")
}
```

Prop 路径支持「点」语法，例如 `user.name` 或 `users.0.name`。`AssertProp` 会把 prop 与你的期望值编码出的 JSON 进行比较，因此你可以传入结构体、映射或切片。`AssertInertia` 还会验证 `resources/js/pages` 中存在匹配的页面文件，因此拼错的组件名会使测试失败。

| 断言 | 断言内容 |
| --- | --- |
| `AssertInertia(component)` | 页面的组件。 |
| `AssertProp(path, want)`、`AssertPropMissing(path)` | prop 的值，或者页面没有该 prop。 |
| `AssertDeferred(props...)` | 页面在渲染后加载每个 prop。 |
| `AssertFlash(path, want)` | 页面的[闪存数据](#flash-data)。 |
| `AssertInertiaMatches(check)` | 使用[流式 JSON 断言](/go/docs/testing#fluent-json-assertions)对 props 进行断言，如下面的[作用域断言](#scoping-assertions)所示。 |
| `AssertTitle(text)`、`AssertMeta(name, content)` | 页面的 [head 元数据](/go/docs/head#testing-the-head)。 |

有时测试需要某个 prop 的值来执行下一步，例如要跟随的邀请链接。请用 `Prop[T]` 直接解码该 prop，或用 `Flash[T]` 解码页面的[闪存数据](#flash-data)，例如页面只显示一次的新 API 令牌：

```go
link := client.Get("/events/7").AssertOK().Prop[string]("inviteLink")

client.Get(link).AssertOK()
```

<a name="scoping-assertions"></a>
### 作用域断言

要断言嵌套的 props，请给 `AssertInertiaMatches` 传入一个函数，并用 `Scope` 进入嵌套对象。函数内的路径相对于作用域中的 prop。使用 `First` 进入列表的第一个元素，使用 `Each` 断言列表中的每个元素：

```go
client.Get("/posts").AssertInertia("Posts/Index").AssertInertiaMatches(func(props *webtest.JSON) {
	props.Count("posts", 2).
		First("posts", func(post *webtest.JSON) {
			post.Equals("title", "Hello").
				Where("views", func(views int) bool { return views > 10 }).
				Scope("author", func(author *webtest.JSON) { author.Equals("name", "Taylor").Etc() })
		}).
		Each("posts", func(post *webtest.JSON) { post.Has("id").Missing("author.email").Etc() })
})
```

如果作用域对象内有任何 prop 未被断言，作用域函数就会失败，从而捕获意外混入页面的 props，例如公开列表中的用户邮箱地址。如果希望允许剩余 props 而不逐一断言，请在作用域末尾调用 `Etc`。在顶层，你可以不检查某些 props，例如 `errors` 和每个页面共享的 props。

<a name="testing-partial-reloads"></a>
### 测试局部重载

要测试页面在[局部重载](#lazy-deferred-and-other-props)期间的行为，请直接重新加载已断言的页面。`ReloadOnly` 只请求指定的 props，与 `router.reload({ only: [...] })` 一致；`ReloadExcept` 请求除列出的 props 之外的所有 props；`Reload` 重新加载整个页面。每次重新加载都会发送测试客户端的 Cookie 和已登录用户：

```go
page := client.Get("/posts/1").AssertPropMissing("reviews")

page.ReloadOnly("reviews").AssertProp("reviews.0.rating", 5)

page.ReloadExcept("reviews").AssertProp("post.id", 1).AssertPropMissing("reviews")
```

要模拟浏览器在初始渲染后获取[延迟 props](#deferred-props)，请调用 `LoadDeferredProps`，或者调用 `LoadDeferredGroups` 只加载特定的延迟组：

```go
page := client.Get("/dashboard").AssertDeferred("stats").AssertPropMissing("stats")

page.LoadDeferredProps().AssertProp("stats.visits", 120)

page.LoadDeferredGroups("sidebar").AssertProp("teams.0.name", "Laravel")
```
