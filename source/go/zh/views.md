# 视图

- [简介](#introduction)
- [创建与渲染视图](#creating-and-rendering-views)
    - [嵌套视图目录](#nested-view-directories)
    - [判断视图是否存在](#determining-if-a-view-exists)
    - [把视图渲染为字符串](#rendering-a-view-to-a-string)
- [向视图传递数据](#passing-data-to-views)
    - [与所有视图共享数据](#sharing-data-with-all-views)
    - [传递 HTML 标记](#passing-markup)
- [渲染片段](#rendering-fragments)
- [重新加载与部署视图](#reloading-and-deploying-views)
- [来自扩展包的视图](#views-from-packages)
- [测试视图](#testing-views)

<a name="introduction"></a>
## 简介

从路由处理器里以字符串形式返回完整的 HTML 文档并不现实。视图把你的 HTML 拆分到 `resources/views` 下的独立文件中，让你的处理器专注于加载页面所需的数据。

Laravel 的视图是用 Go 的 [`html/template`](https://pkg.go.dev/html/template) 编写的[模板](/go/docs/templates)，它会针对每个值出现的位置进行转义，例如 HTML 文本、属性或 URL。例如，`resources/views/greeting.html` 中一个简单的问候视图如下：

```html
<!-- resources/views/greeting.html -->

<html>
    <body>
        <h1>Hello, {{.}}</h1>
    </body>
</html>
```

新建的 Laravel 应用主要使用 [Inertia](/go/docs/inertia) 和 React 构建界面，这是交互式 Web 应用的最佳选择。当你需要服务端渲染的 HTML 页面时（包括配合 [htmx](https://htmx.org) 之类的工具），视图依然很有用；Inertia 的[根视图](/go/docs/inertia#the-root-view)和 HTML [邮件](/go/docs/mail)也会用到视图。

> [!NOTE]
> 想了解循环、布局、辅助函数等模板语法的细节？请参阅[模板指南](/go/docs/templates)。

<a name="creating-and-rendering-views"></a>
## 创建与渲染视图

要创建视图，把一个 `.html` 文件放到 `resources/views` 中，然后在处理器里用 `web.View` 返回它：

```go
package greetings

import "go.laravel.com/web"

func Show(r *web.Request) *web.Response {
	return web.View("greeting", "James")
}
```

第一个参数是视图的名称（即它在 `resources/views` 内的路径，不含 `.html` 扩展名），第二个参数是传给视图的数据，视图以 `.` 的形式读取它。对于不需要数据的视图，传入 `nil`，例如 `web.View("about", nil)`。

视图会在你的处理器返回后立即渲染。如果视图不存在，或者读取了其数据中不存在的字段，Laravel 会以 `500` 错误响应。在[调试模式](/go/docs/errors#debug-mode)下，错误页面会指出视图名称和出错的行。

对于不需要处理器逻辑或自身数据的静态页面，可以直接在 `routes/web.go` 中用 [`route.View("/about", "about", nil)`](/go/docs/routing#view-and-inertia-routes) 注册。

<a name="nested-view-directories"></a>
### 嵌套视图目录

视图可以组织到 `resources/views` 下的子目录中。使用「点」语法引用嵌套视图，因此 `resources/views/admin/profile.html` 会以 `admin.profile` 的形式渲染：

```go
return web.View("admin.profile", user)
```

视图使用同样的点语法包含其他嵌套视图，例如 `{{template "admin.sidebar" .}}`。由于点代表目录，请不要在文件名中使用点。

<a name="determining-if-a-view-exists"></a>
### 判断视图是否存在

有时某个页面会为部分记录使用自己的视图，而其余记录使用共享视图，例如定价页面为少数套餐提供自定义布局。要在渲染之前检查视图是否存在，可以调用 `view.Exists`，传入请求和视图名称。它会同时检查应用的视图和[扩展包](#views-from-packages)注册的视图：

```go
name := "plans." + plan.Slug
if !view.Exists(r, name) {
	name = "plans.default"
}

return web.View(name, plan)
```

<a name="rendering-a-view-to-a-string"></a>
### 把视图渲染为字符串

有时你需要的是视图渲染后的 HTML，而不是 HTTP 响应，比如把生成的报表保存到[文件存储](/go/docs/filesystem)。调用 `view.Render`，传入请求、视图名称和它的数据，它会以字节形式返回 HTML：

```go
package reports

import (
	"go.laravel.com/storage"
	"go.laravel.com/view"
	"go.laravel.com/web"
)

type Summary struct {
	Month  string
	Orders int
}

func Store(r *web.Request) *web.Response {
	html, err := view.Render(r, "reports.summary", Summary{Month: "October", Orders: 42})
	if err != nil {
		return web.Fail(err)
	}

	if err := storage.From(r).Put(r, "reports/october.html", html); err != nil {
		return web.Fail(err)
	}

	return web.Redirect("/reports")
}
```

在[任务](/go/docs/queues)或[命令](/go/docs/console)中，请传入它收到的 `ctx` 而不是 `r`。没有请求时，视图仍然可以用 `route` 构建链接、读取 `config`，但那些读取请求的辅助函数（例如 `csrfField`、`auth` 和 `head`）会使渲染失败。

> [!WARNING]
> 站点的布局通常会调用 `head`，因此继承该布局的视图无法在任务或命令中渲染。请为这类视图提供一个自己的小型布局，不调用任何读取请求的辅助函数。

<a name="passing-data-to-views"></a>
## 向视图传递数据

视图从处理器接收一个值。大多数页面显示的内容不止一项，例如标题和用户列表，因此请传入一个结构体，它的每个字段都会成为视图可以按名称读取的值。例如，下面的处理器加载用户，并把它们连同一个标题传给视图，因此下面的视图可以遍历 `.Users` 并渲染 `{{.Title}}`：

```go
package users

import (
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
)

type IndexPage struct {
	Title string
	Users []models.User
}

func Index(r *web.Request) *web.Response {
	users, err := model.Query[models.User]().OrderBy("name").Get(r)
	if err != nil {
		return web.Fail(err)
	}

	return web.View("users.index", IndexPage{Title: "Users", Users: users})
}
```

```html
<!-- resources/views/users/index.html -->

<h1>{{.Title}}</h1>

<ul>
    {{range .Users}}
        <li>{{.Name}}</li>
    {{end}}
</ul>
```

视图只能读取导出（首字母大写）的字段和方法，因此请用大写字母命名它们。当多个处理器渲染同一个视图时，定义结构体尤其有用，因为编译器会检查每个处理器都提供了正确的字段。你也可以传入 `map[string]any`，但键名拼错时只会渲染出空内容，而不会报错。

<a name="sharing-data-with-all-views"></a>
### 与所有视图共享数据

当应用中的每个视图都需要同一个值（例如客服邮箱地址）时，请用 `config` 辅助函数从[配置](/go/docs/configuration)中读取它，而不是在每个处理器中传入：

```html
<a href="mailto:{{config.Mail.FromAddress}}">Contact support</a>
```

对于配置中没有的值，请在 `bootstrap/app.go` 的 `ViewFuncs` 选项中添加一个返回该值的函数。具体做法请参阅模板指南的[自定义函数](/go/docs/templates#functions-of-your-own)一节。

对于随请求变化的数据（例如用户当前所在的团队），请在[中间件](/go/docs/middleware)中调用 `view.Share`。`view.Share` 返回一个携带该值的请求副本，因此请把这个副本继续传给 `next`。只有该请求期间渲染的视图才会收到共享值：

```go
package teams

import (
	"go.laravel.com/model"
	"go.laravel.com/view"
	"go.laravel.com/web"

	"app/models"
)

func ShareCurrent(r *web.Request, next web.Next) *web.Response {
	id, ok := r.Session().Value[int64]("team_id")
	if !ok {
		return next(r)
	}

	team, err := model.Find[models.Team](r, id)
	if err != nil {
		return web.Fail(err)
	}

	return next(view.Share(r, "team", team))
}
```

在 `bootstrap/app.go` 中用 `m.Web.Append(web.MiddlewareFunc(teams.ShareCurrent))` 把 `ShareCurrent` 加入 `web` 中间件组。此后该请求渲染的每个视图（包括布局）都可以用 `shared` 读取该团队；如果请求没有共享该名称，`shared` 返回空：

```html
{{with shared "team"}}<span>{{.Name}}</span>{{end}}
```

当两个中间件以相同名称共享值时，视图收到的是离处理器更近的那个中间件的值。你不需要共享已登录用户，因为 `{{user}}` 在任何视图中都会返回它，访客则返回空。

<a name="passing-markup"></a>
### 传递 HTML 标记

由于视图会转义它输出的每个字符串，你在处理器中构建的原始 HTML 会显示为字面文本。当你需要渲染可信的 HTML 标记时（例如把 Markdown 转换成的文章正文），请以 `template.HTML` 的形式传给视图。这里的 `renderMarkdown` 是你自己的函数，用你选择的库转换 Markdown：

```go
package posts

import (
	"html/template"

	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
)

type ShowPage struct {
	Post models.Post
	Body template.HTML
}

func Show(r *web.Request) *web.Response {
	post, err := model.Find[models.Post](r, r.PathValue("post"))
	if err != nil {
		return web.Fail(err)
	}

	return web.View("posts.show", ShowPage{Post: post, Body: template.HTML(renderMarkdown(post.Body))})
}
```

随后视图会把 `{{.Body}}` 作为标记输出。

> [!WARNING]
> 绝不要把未经转义或清理的不可信用户输入转换为 `template.HTML`。未转义的 HTML 会按原样渲染，可能导致跨站脚本（XSS）攻击。

<a name="rendering-fragments"></a>
## 渲染片段

有时一个请求只需要页面中的某一部分，例如 [htmx](https://htmx.org) 在提交后原地替换的表单。与其在第二个视图中重复标记，不如从现有视图中渲染一个具名区块。例如，下面的视图把它的表单定义为 `form` 区块：

```html
<!-- resources/views/posts/create.html -->

{{template "layout" .}}

{{define "content"}}{{template "form" .}}{{end}}

{{define "form"}}
<form method="POST" action="/posts" hx-post="/posts" hx-swap="outerHTML">
    {{csrfField}}
    <input name="title" value="{{old "title" .}}">
    {{with error "title"}}<p class="error">{{.}}</p>{{end}}
</form>
{{end}}
```

在响应上调用 `Fragment`，只渲染 `form` 区块，不渲染布局或页面的其余部分：

```go
return web.View("posts.create", "").Fragment("form")
```

如果一个处理器同时处理整页加载和局部更新，请只在请求要求页面片段时调用 `Fragment`。htmx 的每个请求都会带上 `HX-Request` 请求头：

```go
res := web.View("posts.create", "")
if r.Header.Get("HX-Request") != "" {
	res = res.Fragment("form")
}

return res
```

现在正常访问 `/posts/create` 会渲染完整页面，而 htmx 只会收到 `form` 区块。

当 htmx 原地替换的表单未通过[验证](/go/docs/validation)时，请把表单连同错误一起返回，而不是重定向。用 `errors.AsType` 捕获验证错误，并用 `WithErrors` 把它传给视图，这样视图的 `error` 和 `errors` 辅助函数就能显示它：

```go
package posts

import (
	"errors"
	"net/http"

	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"
)

type StorePost struct {
	Title string `json:"title"`
}

func (f *StorePost) Rules() validation.Rules {
	return validation.For(f, rule.Field(&f.Title, rule.Required, rule.Max(255)))
}

func Store(r *web.Request) *web.Response {
	form, err := r.Validate[StorePost]()
	if err != nil {
		invalid, ok := errors.AsType[*web.InputError](err)
		if !ok {
			return web.Fail(err)
		}

		return web.View("posts.create", form.Title).
			Fragment("form").
			WithErrors(invalid).
			WithStatus(http.StatusUnprocessableEntity)
	}

	// Store the post...

	return web.Redirect("/posts")
}
```

由于处理器没有重定向，Laravel 不会闪存旧输入。请自己把用户输入的内容传给视图，就像这个处理器用 `form.Title` 那样，视图会把它作为默认值交给 `old`。默认情况下，htmx 不会替换 `422` 响应，因此需要[对它进行配置](https://htmx.org/docs/#response-handling)。

<a name="reloading-and-deploying-views"></a>
## 重新加载与部署视图

在[调试模式](/go/docs/configuration#debug-mode)下，Laravel 从磁盘上的 `resources/views` 读取视图，并在文件变化时重新读取，因此你的修改无需重启应用即可生效。当 `npm run dev` 运行时，保存视图还会自动刷新浏览器中的页面。

在调试模式之外，Laravel 使用编译进应用二进制文件的视图。新应用在 `resources/resources.go` 中嵌入 `resources/views` 目录，并在 `bootstrap/app.go` 中把它作为 `Views` 选项传给 Laravel，因此你的服务器不需要 `resources/views` 的副本。Laravel 会在应用启动时解析每个视图，因此有语法错误的视图会阻止应用启动，并在错误中指出文件名。

<a name="views-from-packages"></a>
## 来自扩展包的视图

提供页面或邮件的[扩展包](/go/docs/packages)会把自己的视图嵌入模块中一并发布，然后在 `Register` 方法中用 `app.Views` 把它们注册到某个命名空间下：

```go
//go:embed views
var views embed.FS

func (q *Quotes) Register(app *laravel.Registrar) error {
	files, err := fs.Sub(views, "views")
	if err != nil {
		return err
	}
	app.Views("inspire", files)

	return nil
}
```

扩展包的视图通过 `namespace::` 前缀引用，因此 `inspire::quote` 会解析到该扩展包的 `views/quote.html`。Laravel 自己的[邮件组件](/go/docs/mail#mail-components)位于 `mail` 命名空间下。

要在应用中覆盖扩展包的视图，请把自定义视图放到 `resources/views/vendor/inspire/quote.html`，Laravel 会先检查这里，再回退到扩展包中的副本。如果想以扩展包的副本为起点，请用命名空间和视图名称运行 `vendor:publish`，然后编辑它写出的文件：

```shell
laravel vendor:publish inspire quote
```

<a name="testing-views"></a>
## 测试视图

在 [HTTP 测试](/go/docs/testing)中，你可以断言响应渲染了哪个视图，并检查传给它的数据：

```go
package feature_test

import (
	"testing"

	"app/database/factories"
	"app/models"
	"app/tests"
)

func TestTheUsersPageListsUsers(t *testing.T) {
	client := tests.New(t)
	client.Create(factories.User, func(u *models.User) { u.Name = "Taylor" })

	client.Get("/users").
		AssertOK().
		AssertViewIs("users.index").
		AssertViewHas("Users.0.Name", "Taylor").
		AssertViewWhere("Users", func(users []models.User) bool { return len(users) == 1 })
}
```

`AssertViewHas`、`AssertViewMissing`、`AssertViewPresent` 和 `AssertViewWhere` 接受由点分隔的结构体字段、映射键和列表索引组成的路径，并检查直接传给 `web.View` 的数据（不包括中间件[共享](#sharing-data-with-all-views)的数据）。如果要断言渲染出的 HTML 输出本身，请使用 `AssertSee`，它匹配文本时无论视图是否转义过，因此 `AssertSee("Tom & Jerry")` 也能匹配 `Tom &amp; Jerry`。

要一次性检查整个页面，请把视图名称和你期望的数据传给 `AssertRenders`。Laravel 会用响应的请求和会话渲染该视图并比较 HTML，指出两者的差异：

```go
client.Get("/greeting").AssertOK().AssertRenders("greeting", "James")
```
