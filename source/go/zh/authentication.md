# 认证

- [简介](#introduction)
- [初始设置](#setting-up)
    - [你的用户类型](#your-user-type)
    - [会话中间件](#the-session-middleware)
    - [自行查找用户](#finding-users-yourself)
    - [命名页面](#naming-pages)
- [让用户登录](#logging-users-in)
    - [尝试登录](#attempting-a-login)
    - [限制登录尝试](#throttling-login-attempts)
    - [记住用户](#remembering-users)
    - [登录已有用户](#logging-in-a-user-you-already-have)
    - [自行处理登录失败](#handling-a-failed-login-yourself)
- [获取已登录用户](#retrieving-the-logged-in-user)
- [保护路由](#protecting-routes)
    - [重定向访客](#redirecting-guests)
    - [仅限访客的页面](#pages-for-guests-only)
- [退出登录](#logging-out)
    - [让其他设备退出登录](#logging-out-other-devices)
- [修改密码](#changing-a-password)
- [无状态认证](#stateless-authentication)
- [测试](#testing)

<a name="introduction"></a>
## 简介

Laravel 内置基于会话的认证，可用于校验密码、借助[会话](/go/docs/session)和「记住我」Cookie 保持用户登录状态、[重置忘记的密码](/go/docs/passwords)以及[验证邮箱地址](/go/docs/verification)。你的应用负责提供页面和表单。如果你希望用户通过 Google、GitHub 或 Microsoft 登录，请参阅[社交登录指南](/go/docs/social-login)。

认证通过中间件和一组用户查询来实现。`auth.Session` 中间件会根据 `web` 路由上的会话 Cookie 为每个请求识别用户，而查询则从存储（通常是 `users` 表）中加载该用户。对于发送令牌而不是会话 Cookie 的 API 客户端，你可以编写一个[请求守卫](#stateless-authentication)。

一旦认证确定了用户是谁，[授权](/go/docs/authorization)就会决定他们可以执行哪些操作。

<a name="setting-up"></a>
## 初始设置

新应用包含 `User` 模型、`users` 表的迁移，以及 `bootstrap/app.go` 中的会话中间件，而登录、注册和退出登录路由则留给你在应用中自行实现。下面的小节会逐一介绍每个部分，以便你进行自定义，例如改为按用户名而不是邮箱登录用户。

<a name="your-user-type"></a>
### 你的用户类型

你的用户是一个[模型](/go/docs/models)，包含 `ID`、保存密码[哈希](/go/docs/hashing)的 `Password` 以及 `RememberToken`。Laravel 会按名称读取这些字段。新应用中位于 `models/user.go` 的 `User` 模型如下：

```go
package models

import "time"

type User struct {
	ID              int64      `json:"id"`
	Name            string     `json:"name"`
	Email           string     `json:"email"`
	EmailVerifiedAt *time.Time `json:"email_verified_at"`
	Password        string     `json:"-"`
	RememberToken   *string    `json:"-"`
	CreatedAt       time.Time  `json:"created_at"`
	UpdatedAt       time.Time  `json:"updated_at"`
}
```

`json:"-"` 标签会让密码哈希和记住令牌不出现在任何包含用户的页面和 JSON 响应中，因此在你添加自己的字段时请保留它们。

`users` 表需要一个 `password` 列和一个可为空的 `remember_token` 列。新应用中的[迁移](/go/docs/migrations)会创建这两个列：

```go
package migrations

import (
	"context"

	"go.laravel.com/schema"
)

func createUsersTable(ctx context.Context) error {
	return schema.Create(ctx, "users", func(table *schema.Blueprint) {
		table.ID()
		table.String("name")
		table.String("email").Unique()
		table.Timestamp("email_verified_at").Nullable()
		table.String("password")
		table.RememberToken()
		table.Timestamps()
	})
}
```

<a name="the-session-middleware"></a>
### 会话中间件

`auth.Session` 中间件把已登录用户的 ID 保存在会话中，并在每个请求上加载该用户。它依赖会话，因此请把它追加到 `web` 组中 `StartSession` 之后。新应用会在 `bootstrap/app.go` 中这样做：

```go
import (
	laravel "go.laravel.com"
	"go.laravel.com/auth"
	"go.laravel.com/config"

	"app/models"
)

Middleware: func(m *laravel.Middleware, cfg *config.Config) {
	m.Web.Append(auth.Session[models.User]{})
},
```

类型参数指定你的用户类型。在没有其他设置的情况下，`auth.Session` 会在该模型的表中查找用户，用户使用邮箱地址登录。要改为按另一列登录，例如用户名，请设置 `Username`：

```go
m.Web.Append(auth.Session[models.User]{Username: "username"})
```

如果你需要把特定账户排除在应用之外，例如被停用的用户，可以[自行查找用户](#finding-users-yourself)，或者在[登录](#handling-a-failed-login-yourself)期间检查他们的账户状态。

一个应用只有一个 `auth.Session` 中间件，对应一种用户类型。对于管理员之类的角色，请把角色存储在 `User` 模型上，并在[能力](/go/docs/authorization)中检查它。

<a name="finding-users-yourself"></a>
### 自行查找用户

Laravel 会查找登录的用户、在每个请求上加载已登录用户，并用 `auth.ModelUsers` 保存新密码，它会读写你的用户模型表。如果你需要自定义这些查询，例如阻止被停用的账户登录，请编写一个嵌入 `auth.ModelUsers` 并替换所需方法的类型。例如，如果你的 `users` 表有一个可为空的 `suspended_at` 列，下面 `models/users.go` 中的类型会排除被停用的账户：

```go
package models

import (
	"context"

	"go.laravel.com/auth"
	"go.laravel.com/model"
)

type Users struct {
	auth.ModelUsers[User]
}

func (Users) Find(ctx context.Context, id string) (*User, error) {
	user, err := model.Query[User]().WhereNull("suspended_at").Find(ctx, id)

	return auth.Found(&user, err)
}

func (Users) FindForLogin(ctx context.Context, email string) (*User, error) {
	user, err := model.Query[User]().WhereNull("suspended_at").Where("email", "=", email).First(ctx)

	return auth.Found(&user, err)
}
```

然后在 `bootstrap/app.go` 中注册该类型，并以你的用户类型作为类型参数：

```go
Users: []laravel.UserProvider{laravel.Users[models.User](models.Users{})},
```

此后，Laravel 在所有查找用户的地方都会使用你的类型：通过 `auth.Session` 的登录、由[请求守卫](#stateless-authentication)认证的路由、[密码重置](/go/docs/passwords)以及[邮箱验证](/go/docs/verification)。已经登录的被停用用户会在下一次请求时退出登录。

<a name="naming-pages"></a>
### 命名页面

Laravel 需要知道哪些路由提供几个核心认证页面，以便把访客重定向到你的登录表单，并构建密码重置和邮箱验证链接。Laravel 按[路由名称](/go/docs/routing#named-routes)查找这些页面，因此请为你的应用拥有的这些路由指定以下名称：

| 路由名称 | 页面 | 谁会把用户送到这里 |
| --- | --- | --- |
| `login` | 登录页面 | [`Authenticate`](#redirecting-guests)，用于访客 |
| `dashboard`，否则 `home` | 已登录用户的主页 | [`RedirectIfAuthenticated`](#pages-for-guests-only)，用于已登录用户 |
| `password.reset` | 设置新密码的表单 | [密码重置邮件](/go/docs/passwords#sending-reset-links)中的链接 |
| `verification.notice` | 要求用户验证邮箱的页面 | [`RequireVerifiedEmail`](/go/docs/verification#requiring-a-verified-email) |
| `verification.verify` | 验证邮箱的处理器 | [验证邮件](/go/docs/verification#sending-verification-links)中的链接 |

例如，`routes/web.go` 中的这个路由为你的登录页面命名：

```go
route.Get("/login", sessions.Create).Name("login")
```

你不需要为每个页面命名，只需命名你的应用实际拥有的页面。例如，如果你的用户不验证邮箱，就可以不设置 `verification.notice` 和 `verification.verify`。Laravel 邮件中的链接会填充其路由的某些参数，因此 `password.reset` 路由需要 `{token}` 参数，`verification.verify` 路由需要 `{id}` 和 `{hash}`。

<a name="logging-users-in"></a>
## 让用户登录

用户通过登录页面上的表单登录。表单提交到的处理器会检查用户的邮箱和密码，然后把用户存入会话，这样你的处理器就能在后续请求中获取他们。

<a name="attempting-a-login"></a>
### 尝试登录

在该处理器中，验证表单并把邮箱和密码传给 `auth.Attempt`。它会查找用户、检查密码并让用户登录：

```go
package sessions

import (
	"go.laravel.com/auth"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"
)

type Login struct {
	Email    string `json:"email" transform:"lowercase"`
	Password string `json:"password"`
	Remember bool   `json:"remember"`
}

func (f *Login) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Email, rule.Required, rule.Email),
		rule.Field(&f.Password, rule.Required),
	)
}

func Store(r *web.Request) *web.Response {
	form, err := r.Validate[Login]()
	if err != nil {
		return web.Fail(err)
	}

	if err := auth.Attempt(r, form.Email, form.Password, form.Remember); err != nil {
		return web.Fail(err)
	}

	return auth.RedirectIntendedRoute("dashboard")
}
```

当邮箱或密码错误时，`Attempt` 会返回一个[验证](/go/docs/validation)错误。浏览器会带着 `email` 字段上的「These credentials do not match our records.」回到表单，而 JSON 客户端会收到 `422`。如果你在 `auth.Session` 上设置了 `Username`，错误会改为放在该字段上，因此请给表单字段取相同的名称。

如果你的登录页面同时还有注册表单，请用 `r.ValidateIn[Login]("login")` 而不是 `r.Validate` 来验证登录表单。这样凭据错误会与表单的其他错误一起放在 `login` 错误包中，视图可以用 `{{error "email" "login"}}` 读取它。要了解更多，请参阅验证指南中关于[包含多个表单的页面](/go/docs/validation#pages-with-several-forms)的部分。

成功后，`Attempt` 会给会话分配新的 ID，并把用户存入其中。`auth.RedirectIntendedRoute` 会把用户送到他们在被 [`Authenticate`](#redirecting-guests) 送去登录之前试图访问的页面，否则送到你指定的命名路由（`auth.RedirectIntended` 则改为回退到路径字符串）。

Laravel 使用 bcrypt 计算密码哈希。当你提高 `BCRYPT_ROUNDS` 时，`Attempt` 会在用户下次登录时用新的轮数重新计算密码哈希，如[哈希](/go/docs/hashing#determining-if-a-password-needs-to-be-rehashed)所述。

<a name="throttling-login-attempts"></a>
### 限制登录尝试

请对登录处理器进行限流，避免攻击者在一分钟内尝试数千个密码。要只统计失败的尝试，并在用户登录成功后清零计数器，请在调用 `auth.Attempt` 之前检查[速率限制](/go/docs/rate-limiting#counting-only-some-attempts)，并且只在失败时调用 `rate.Hit`：

```go
package sessions

import (
	"errors"
	"strings"

	"go.laravel.com/auth"
	"go.laravel.com/rate"
	"go.laravel.com/web"
)

func Store(r *web.Request) *web.Response {
	form, err := r.Validate[Login]()
	if err != nil {
		return web.Fail(err)
	}

	limit := rate.PerMinute(5)
	key := "login:" + strings.ToLower(form.Email) + "|" + r.IP()

	if _, err := rate.Check(r, key, limit); err != nil {
		if tooMany, ok := errors.AsType[*rate.TooManyAttemptsError](err); ok {
			return web.Fail(tooMany.On("email", "Too many login attempts. Please try again later."))
		}

		return web.Fail(err)
	}

	if err := auth.Attempt(r, form.Email, form.Password, form.Remember); err != nil {
		_, _ = rate.Hit(r, key, limit)

		return web.Fail(err)
	}

	_ = rate.Clear(r, key)

	return auth.RedirectIntendedRoute("dashboard")
}
```

<a name="remembering-users"></a>
### 记住用户

许多应用会在登录表单上显示「记住我」复选框。请把复选框的值作为最后一个参数传给 `Attempt`：

```go
if err := auth.Attempt(r, form.Email, form.Password, form.Remember); err != nil {
	return web.Fail(err)
}
```

被记住的用户会获得一个加密的 `remember_web` Cookie，有效期为 400 天。会话过期后，该 Cookie 会在用户下次访问时让他们重新登录。

<a name="logging-in-a-user-you-already-have"></a>
### 登录已有用户

要在不校验密码的情况下让用户登录，例如在注册之后立即登录，请把他们传给 `auth.Login`。最后一个参数表示是否记住他们：

```go
package registrations

import (
	"go.laravel.com/auth"
	"go.laravel.com/hash"
	"go.laravel.com/model"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"

	"app/models"
)

type SignUp struct {
	Name     string `json:"name"`
	Email    string `json:"email" transform:"lowercase"`
	Password string `json:"password"`
}

func (f *SignUp) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Name, rule.Required, rule.Max(255)),
		rule.Field(&f.Email, rule.Required, rule.Email, model.Unique[models.User]()),
		rule.Field(&f.Password, rule.Required, rule.Min(8), hash.Password, rule.Confirmed),
	)
}

func Store(r *web.Request) *web.Response {
	form, err := r.Validate[SignUp]()
	if err != nil {
		return web.Fail(err)
	}

	hashed, err := hash.Make(r, form.Password)
	if err != nil {
		return web.Fail(err)
	}

	user := models.User{Name: form.Name, Email: form.Email, Password: hashed}
	if err := model.Create(r, &user); err != nil {
		return web.Fail(err)
	}

	if err := auth.Login(r, &user, false); err != nil {
		return web.Fail(err)
	}

	return web.RedirectRoute("dashboard")
}
```

在存储之前请先[哈希](/go/docs/hashing)密码，这样明文永远不会进入数据库。`hash.Password` 规则会让过长而无法哈希的密码验证失败，因此用户会在密码字段上看到错误，而不是错误页面。

在 PostgreSQL 和 SQLite 上，文本比较区分大小写，因此 `Taylor@example.com` 和 `taylor@example.com` 在注册或登录时不会匹配。添加 `transform:"lowercase"` 可以在 `model.Unique` 和 `auth.Attempt` 运行之前规范化邮箱地址。要了解更多，请参阅验证指南中关于[转换输入字段](/go/docs/validation#transforming-input-fields)的部分。

<a name="handling-a-failed-login-yourself"></a>
### 自行处理登录失败

`Attempt` 会先调用 `auth.Validate`，再调用 `auth.Login`。当你希望自行决定登录失败时的行为时，请自己调用这两个函数。`Validate` 会返回邮箱和密码匹配的用户（不让他们登录），或者返回 nil。

例如，假设你的 `users` 表有一个可为空的 `suspended_at` 列，`User` 把它保存在 `SuspendedAt *time.Time` 字段中。下面这个处理器用于[上文](#attempting-a-login)的 `Login` 表单，它会记录失败的尝试，并告诉被停用的用户为什么无法登录：

```go
import (
	"log/slog"

	"go.laravel.com/auth"
	"go.laravel.com/web"

	"app/models"
)

func Store(r *web.Request) *web.Response {
	form, err := r.Validate[Login]()
	if err != nil {
		return web.Fail(err)
	}

	user, err := auth.Validate[models.User](r, form.Email, form.Password)
	if err != nil {
		return web.Fail(err)
	}
	if user == nil {
		slog.InfoContext(r, "failed login", "email", form.Email)

		return web.Invalid("email", "These credentials do not match our records.")
	}
	if user.SuspendedAt != nil {
		return web.Invalid("email", "This account has been suspended.")
	}

	if err := auth.Login(r, user, form.Remember); err != nil {
		return web.Fail(err)
	}

	return auth.RedirectIntended("/dashboard")
}
```

<a name="retrieving-the-logged-in-user"></a>
## 获取已登录用户

在处理器中，用你的用户类型调用 `r.User` 即可获取已登录用户，访客则为 `nil`：

```go
package dashboard

import (
	"go.laravel.com/inertia"
	"go.laravel.com/web"

	"app/models"
)

func Show(r *web.Request) *web.Response {
	user := r.User[models.User]()

	return inertia.Render("Dashboard", inertia.Props{"name": user.Name})
}
```

在受 [`Authenticate`](#protecting-routes) 保护的路由上，用户永远不会是 nil。会话中间件会在你的处理器运行之前加载一次用户，因此 `r.User` 不返回错误，请求期间的每次调用都共享这一次查找。

处理器之下的代码通过 `auth.User` 从它的 `ctx` 读取用户，因此不需要把用户作为参数传入。在访客也能看到的页面上，请检查是否为 nil：

```go
package dashboard

import (
	"context"

	"go.laravel.com/auth"

	"app/models"
)

func greeting(ctx context.Context) string {
	if user := auth.User[models.User](ctx); user != nil {
		return "Welcome back, " + user.Name
	}

	return "Welcome"
}
```

处理器会调用 `greeting(r)`。同样的调用在[监听器](/go/docs/events)中也能工作，此时 `auth.User` 返回分发事件的用户。新应用会在 `models/user.go` 中把 `auth.User` 包装成 `models.CurrentUser`，这样读取用户的代码就不必在方括号中重复类型：

```go
func CurrentUser(ctx context.Context) *User {
	return auth.User[User](ctx)
}
```

当你只需要知道是否有人登录、而不需要用户本身时，请调用 `auth.Check`。`auth.ID` 以文本形式返回已登录用户的 ID，访客则为 `""`：

```go
if auth.Check(r) {
	// The user is logged in...
}

if id := auth.ID(r); id != "" {
	// ...
}
```

两者也接受上下文，因此它们可以在[中间件](/go/docs/middleware)以及处理器调用的代码中使用。

你页面的布局通常也会显示用户，例如在导航栏中。你可以通过 `bootstrap/app.go` 中的 `share` 函数把已登录用户以 `auth.user` prop 共享给每个 Inertia 页面，这样每个处理器就不必传入它。要了解更多，请参阅 Inertia 指南中关于[共享数据](/go/docs/inertia#shared-data)的部分。在[视图](/go/docs/templates)中，`user` 函数返回已登录用户，如模板指南中关于[用户与能力](/go/docs/templates#users-and-abilities)的部分所述。

[队列任务](/go/docs/queues)、命令和调度任务没有已登录用户，因此 `auth.User` 在那里会 panic。请改为在[模型字段](/go/docs/queues#models-in-jobs)中把任务所代表的用户传给它。如果任务运行会从上下文读取已登录用户的代码（例如记录谁发布了文章的监听器），请用 `auth.WithUser` 让用户登录。它返回一个该用户已登录的上下文副本，因此 `auth.User`、`auth.Check` 和 `auth.Authorize` 的行为与在请求中一样：

```go
package jobs

import (
	"context"

	"go.laravel.com/auth"

	"app/models"
	"app/posts"
)

type PublishPost struct {
	Author models.User `queue:"model"`
	Post   models.Post `queue:"model"`
}

func (j PublishPost) Handle(ctx context.Context) error {
	ctx = auth.WithUser(ctx, &j.Author)

	return posts.Publish(ctx, &j.Author, &j.Post)
}
```

这里的 `app/posts` 代表一个[你自己的包](/go/docs/structure#adding-your-own-packages)，它接收作者作为参数。

<a name="protecting-routes"></a>
## 保护路由

`auth.Authenticate` 中间件只允许已登录用户通过。请在路由文件中把它附加到一组路由上：

```go
package routes

import (
	"go.laravel.com/auth"
	"go.laravel.com/config"
	"go.laravel.com/routing"

	"app/handlers/dashboard"
	"app/handlers/settings"
)

func Web(route *routing.Router, cfg *config.Config) {
	route.Middleware(auth.Authenticate{}).Group(func(route *routing.Router) {
		route.Get("/dashboard", dashboard.Show).Name("dashboard")
		route.Get("/settings", settings.Show)
	})
}
```

<a name="redirecting-guests"></a>
### 重定向访客

`Authenticate` 会把访客送到名为 [`login`](#naming-pages) 的路由。如果访客正在通过 `GET` 访问某个页面，`Authenticate` 会把该页面的 URL 存入会话，这样 `auth.RedirectIntended` 就能在他们登录后送他们回到那里。期望 JSON 的请求，或者没有 `login` 路由的应用，会改为收到 `401`。

处理器或表单也可以通过返回 `auth.ErrUnauthenticated` 来把访客送到登录页面。

<a name="pages-for-guests-only"></a>
### 仅限访客的页面

`auth.RedirectIfAuthenticated` 中间件会把已登录用户送到名为 `dashboard` 的路由，否则送到 `home`，再否则送到 `/`。请把它用于只有访客需要的页面，例如登录页面：

```go
route.Middleware(auth.RedirectIfAuthenticated{}).Group(func(route *routing.Router) {
	route.Get("/login", sessions.Create).Name("login")
	route.Post("/login", sessions.Store)
})
```

<a name="logging-out"></a>
## 退出登录

要让用户退出登录，请调用 `auth.Logout`。它会移除会话数据、为会话分配新的 ID 和 CSRF 令牌，并让用户在所有设备上的「记住我」Cookie 失效：

```go
import (
	"go.laravel.com/auth"
	"go.laravel.com/inertia"
	"go.laravel.com/web"
)

func Destroy(r *web.Request) *web.Response {
	if err := auth.Logout(r); err != nil {
		return web.Fail(err)
	}

	inertia.ClearHistory(r)

	return web.Redirect("/")
}
```

退出登录后，浏览器的后退按钮仍可能显示用户在登录状态下看过的页面。使用 [Inertia](/go/docs/inertia#history-encryption) 时，请在 `bootstrap/app.go` 的 `inertia.Middleware` 中开启历史加密，并在用户退出登录时调用 `inertia.ClearHistory`，如上所示。这样后退按钮就无法恢复那些页面：

```go
m.Web.Append(inertia.Middleware{
	Share:          share,
	ErrorPage:      "Error",
	EncryptHistory: true,
})
```

<a name="logging-out-other-devices"></a>
### 让其他设备退出登录

在共用电脑上保持登录的用户可能希望从自己的设备上让那台电脑退出登录。要让用户退出其他会话而不退出当前设备，请确认他们当前的密码并把它传给 `auth.UpdatePassword`：

```go
import (
	"go.laravel.com/auth"
	"go.laravel.com/inertia"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"
)

type LogoutOtherDevices struct {
	Password string `json:"password"`
}

func (f *LogoutOtherDevices) Rules() validation.Rules {
	return validation.For(f, rule.Field(&f.Password, rule.Required, auth.CurrentPassword))
}

func LogoutOthers(r *web.Request) *web.Response {
	form, err := r.Validate[LogoutOtherDevices]()
	if err != nil {
		return web.Fail(err)
	}

	if err := auth.UpdatePassword(r, form.Password); err != nil {
		return web.Fail(err)
	}

	inertia.Flash(r, "status", "You're logged out on your other devices.")

	return web.Back()
}
```

当字段与已登录用户的密码不匹配时，[`auth.CurrentPassword`](/go/docs/validation#current-password) 规则会拒绝该表单。

在底层，Laravel 会在每个会话和「记住我」Cookie 中存储用户密码哈希的签名指纹，并在每个请求上检查它。bcrypt 每次哈希密码都会生成新的随机盐，因此即使密码相同，`UpdatePassword` 也会存储不同的哈希。Laravel 会给当前设备新的指纹，因此它保持登录状态，而其他设备的会话和「记住我」Cookie 会在下一次请求时无法通过检查并退出登录。

<a name="changing-a-password"></a>
## 修改密码

要修改已登录用户的密码，请调用 `auth.UpdatePassword`。它会哈希密码、存储哈希，并保持当前设备登录。同时要求输入当前密码，这样发现用户笔记本电脑未锁屏的人就无法接管账户：

```go
import (
	"go.laravel.com/auth"
	"go.laravel.com/hash"
	"go.laravel.com/inertia"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"
)

type UpdatePassword struct {
	CurrentPassword string `json:"current_password"`
	Password        string `json:"password"`
}

func (UpdatePassword) Authorize(r *web.Request) error {
	return auth.Authenticated(r)
}

func (f *UpdatePassword) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.CurrentPassword, rule.Required, auth.CurrentPassword),
		rule.Field(&f.Password, rule.Required, rule.Min(8), hash.Password, rule.Confirmed),
	)
}

func Update(r *web.Request) *web.Response {
	form, err := r.Validate[UpdatePassword]()
	if err != nil {
		return web.Fail(err)
	}

	if err := auth.UpdatePassword(r, form.Password); err != nil {
		return web.Fail(err)
	}

	inertia.Flash(r, "status", "Password updated.")

	return web.Back()
}
```

表单的 [`Authorize`](/go/docs/validation#authorizing-the-request) 方法会在表单验证之前把访客送到登录页面，`hash.Password` 则让密码保持在 bcrypt 能够[读取](/go/docs/hashing#password-length)的范围内。

修改密码会让用户退出其他所有会话和「记住我」Cookie，包括攻击者正在使用的那些。只要存储的哈希发生变化就会如此，即使你以其他方式存储它（例如通过命令）也一样。

<a name="stateless-authentication"></a>
## 无状态认证

API 客户端（例如移动应用或其他服务器）通常使用 bearer 令牌、API 密钥请求头或签名凭据而不是会话 Cookie 来认证每个请求。要认证这些无状态请求，请编写一个请求守卫。请求守卫是一个函数，它检查传入的请求并返回匹配的用户，无法认证时返回 `nil`。

请存储每个 API 令牌的哈希而不是令牌本身，这样即使数据库泄露也不会泄露可用的令牌。对于长的随机令牌，SHA-256 哈希就足够了，而且与 bcrypt 哈希不同，数据库可以按它查找行。例如，假设你的 `users` 表有一个保存 SHA-256 哈希的 `api_token` 列。下面位于 `handlers/apitokens/apitokens.go` 的守卫会从 `Authorization: Bearer` 请求头读取 API 令牌：

```go
package apitokens

import (
	"crypto/sha256"
	"encoding/hex"

	"go.laravel.com/auth"
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
)

func User(r *web.Request) (*models.User, error) {
	token := r.BearerToken()
	if token == "" {
		return nil, nil
	}
	sum := sha256.Sum256([]byte(token))

	user, err := model.Query[models.User]().Where("api_token", "=", hex.EncodeToString(sum[:])).First(r)

	return auth.Found(&user, err)
}
```

要用该守卫保护路由，请使用 `auth.Via`，它会为每个请求运行该守卫：

```go
func API(route *routing.Router, cfg *config.Config) {
	route.Middleware(auth.Via(apitokens.User)).Get("/me", users.Me)
}
```

如果守卫返回 nil，请求会得到 `Authenticate` 给访客的结果：在 API 路由上是 `401`。否则，`r.User`、`auth.Can` 和其他函数会在你的处理器中返回该守卫的用户：

```go
func Me(r *web.Request) *web.Response {
	return web.JSON(r.User[models.User]())
}
```

请求守卫不需要会话，因此它适用于 `api` 组中的路由。由于那里没有会话，`Attempt`、`Login`、`Logout` 和 `UpdatePassword` 在这些路由上会返回错误。

<a name="testing"></a>
## 测试

要以已登录用户的身份发送测试请求，请在测试客户端上使用 `ActingAs`：

```go
package feature_test

import (
	"testing"

	"app/database/factories"
	"app/tests"
)

func TestTheDashboardGreetsTheUser(t *testing.T) {
	client := tests.New(t)
	user := client.Create(factories.User)

	client.ActingAs(&user).Get("/dashboard").AssertOK().AssertSee("Hello, " + user.Name)
}
```

`ActingAs` 也适用于受[请求守卫](#stateless-authentication)保护的路由，而且不会运行该守卫。

新应用中的 [`User` 工厂](/go/docs/factories)会创建密码为 `password` 的用户。要测试登录本身，请用工厂创建用户，并把他们的凭据提交到你的登录路由。客户端会为下一次请求保留响应中的 Cookie，以及其中的会话：

```go
import "net/url"

func TestUsersCanLogIn(t *testing.T) {
	client := tests.New(t)
	user := client.Create(factories.User)

	client.Post("/login", url.Values{"email": {user.Email}, "password": {"password"}}).
		AssertRedirect("/dashboard").
		AssertAuthenticatedAs(&user)

	client.Get("/dashboard").AssertOK()
}
```

`AssertAuthenticated` 检查请求结束后会话中是否有已登录用户，`AssertAuthenticatedAs(&user)` 检查是哪位用户，`AssertGuest` 检查会话中是否没有用户，例如登录失败之后。要检查登录是否记住了用户，请使用 `AssertCookiePresent("remember_web")`。

> [!NOTE]
> 认证断言会读取会话，而 `ActingAs` 让用户登录时不使用会话。除非处理器让某个用户登录，否则用 `ActingAs` 发送的请求在这些断言中会被视为访客。
