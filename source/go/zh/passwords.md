# 重置密码

- [简介](#introduction)
- [准备你的应用](#preparing-your-application)
- [路由](#routing)
- [发送重置链接](#sending-reset-links)
- [重置密码](#resetting-the-password)
    - [重置后让用户登录](#logging-the-user-in-after-a-reset)
    - [在显示表单前检查链接](#checking-a-link-before-showing-the-form)
- [自定义重置邮件](#customizing-the-reset-email)
- [测试](#testing)

<a name="introduction"></a>
## 简介

Laravel 内置了密码重置支持：生成并校验重置令牌、发送重置链接邮件，以及更新哈希后的密码，而路由和表单仍由你的应用自己掌控。

开始之前，请先配置[认证](/go/docs/authentication)，让用户能够登录。

<a name="preparing-your-application"></a>
## 准备你的应用

Laravel 通过你的[邮件发送器](/go/docs/mail)发送密码重置邮件，收件地址由 `User` 模型的 `MailAddress` 方法返回。请在 `models/user.go` 中把这个方法加到 `User` 模型上，正如邮件指南中[收件人](/go/docs/mail#recipients)一节所述：

```go
func (u User) MailAddress() mail.Address {
	return mail.Address{Name: u.Name, Email: u.Email}
}
```

重置邮件是[排队](/go/docs/mail#queueing-mail)发送的，因此响应不必等待你的邮件服务商，这也意味着必须有[队列工作进程](/go/docs/queues#running-the-worker)在运行才能投递它们。

Laravel 把重置令牌保存在默认的[缓存](/go/docs/cache)存储中。当你运行多台服务器时，请使用所有服务器共享的存储，例如 `database` 或 `redis`，而不是 `memory`。

重置链接以请求的 host 开头。在生产环境中，Laravel 只应答 `APP_URL` 中配置的 host 及其子域名的请求，因此伪造的 `Host` 头无法把链接指向其他站点。如果你还提供其他域名，请把它们加入[受信任的 host](/go/docs/middleware#trusting-hosts)。

<a name="routing"></a>
## 路由

一次重置需要四个路由：两个用于显示忘记密码表单和发送链接，两个用于显示重置表单和保存新密码。把它们加到 `routes/web.go` 中，指向你自己 `passwords` 包里的处理器，并放在 `RedirectIfAuthenticated` 之后，后者会把已登录的用户送到其首页。

把重置表单的路由命名为 `password.reset`，因为重置邮件中的链接[指向它](/go/docs/authentication#naming-pages)。每个链接都在路由的 `{token}` 参数中携带重置令牌，因此如果 `password.reset` 路由缺少该参数，应用会拒绝启动：

```go
import (
	"go.laravel.com/auth"
	"go.laravel.com/routing"

	"app/handlers/passwords"
)

route.Middleware(auth.RedirectIfAuthenticated{}).Group(func(route *routing.Router) {
	route.Get("/forgot-password", passwords.ShowForgotPassword)
	route.Post("/forgot-password", passwords.SendResetLink)
	route.Get("/reset-password/{token}", passwords.ShowResetPassword).Name("password.reset")
	route.Post("/reset-password", passwords.ResetPassword)
})
```

<a name="sending-reset-links"></a>
## 发送重置链接

你的忘记密码页面应显示一个含 `email` 字段的表单。用户提交后，验证该邮箱并将其传给 `auth.SendResetLink`，它会向该用户发送一封包含重置页面链接的邮件：

```go
package passwords

import (
	"go.laravel.com/auth"
	"go.laravel.com/inertia"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"

	"app/models"
)

type ForgotPassword struct {
	Email string `json:"email"`
}

func (f *ForgotPassword) Rules() validation.Rules {
	return validation.For(f, rule.Field(&f.Email, rule.Required, rule.Email))
}

func ShowForgotPassword(r *web.Request) *web.Response {
	return inertia.Render("auth/ForgotPassword")
}

func SendResetLink(r *web.Request) *web.Response {
	form, err := r.Validate[ForgotPassword]()
	if err != nil {
		return web.Fail(err)
	}

	if err := auth.SendResetLink[models.User](r, form.Email); err != nil {
		return web.Fail(err)
	}

	inertia.Flash(r, "status", "If that email has an account, we've sent it a reset link.")

	return web.Back()
}
```

处理器在重定向之前用 `inertia.Flash` 闪现状态消息，因此忘记密码页面会在其 `flash` 字段中收到这条消息。要了解更多，请查看 Inertia 指南中[闪存数据](/go/docs/inertia#flash-data)一节。

当没有用户匹配该邮箱时，`SendResetLink` 什么也不发送，并返回 `nil`，因此响应永远不会暴露账号是否存在。请让两种情况下的状态消息保持完全一致。如果用户在 60 秒内再次请求链接，`SendResetLink` 会跳过发送；否则新链接会取代先前的链接。

<a name="resetting-the-password"></a>
## 重置密码

邮件中的链接会打开你的 `password.reset` 路由。重置令牌通过 `{token}` 路由参数传入，邮箱地址通过查询字符串传入，例如 `https://acme.test/reset-password/4Fq…?email=taylor%40laravel.com`。

你的重置页面应显示一个表单，包含邮箱、新密码及其确认，并在隐藏字段中放入令牌。用户提交后，把表单的值传给 `auth.ResetPassword`：

```go
package passwords

import (
	"go.laravel.com/auth"
	"go.laravel.com/hash"
	"go.laravel.com/inertia"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"

	"app/models"
)

type NewPassword struct {
	Token    string `json:"token"`
	Email    string `json:"email"`
	Password string `json:"password"`
}

func (f *NewPassword) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Token, rule.Required),
		rule.Field(&f.Email, rule.Required, rule.Email),
		rule.Field(&f.Password, rule.Required, rule.Min(8), hash.Password, rule.Confirmed),
	)
}

func ShowResetPassword(r *web.Request) *web.Response {
	return inertia.Render("auth/ResetPassword", inertia.Props{
		"token": r.PathValue("token"),
		"email": r.URL.Query().Get("email"),
	})
}

func ResetPassword(r *web.Request) *web.Response {
	form, err := r.Validate[NewPassword]()
	if err != nil {
		return web.Fail(err)
	}

	if _, err := auth.ResetPassword[models.User](r, form.Email, form.Token, form.Password); err != nil {
		return web.Fail(err)
	}

	inertia.Flash(r, "status", "Your password has been reset.")

	return web.RedirectRoute("login")
}
```

让邮箱字段保持只读，并设置 `autocomplete="username"`，这样密码管理器会为该账号保存新密码。

`ResetPassword` 会校验重置令牌、保存新密码并返回用户。每个重置令牌只能使用一次，有效期为 60 分钟。如果重置令牌无效或已过期，`ResetPassword` 会在 `email` 字段上返回验证错误，消息为 "This password reset token is invalid."，所以要为该字段显示错误。与[修改密码](/go/docs/authentication#changing-a-password)一样，重置会让用户在所有设备上退出登录。

<a name="logging-the-user-in-after-a-reset"></a>
### 重置后让用户登录

`ResetPassword` 不会让用户登录。如果你想让用户直接登录，而不是被送到登录页，可以把 `ResetPassword` 返回的用户传给 `auth.Login`：

```go
func ResetPassword(r *web.Request) *web.Response {
	form, err := r.Validate[NewPassword]()
	if err != nil {
		return web.Fail(err)
	}

	user, err := auth.ResetPassword[models.User](r, form.Email, form.Token, form.Password)
	if err != nil {
		return web.Fail(err)
	}

	if err := auth.Login(r, user, false); err != nil {
		return web.Fail(err)
	}

	return web.RedirectRoute("dashboard")
}
```

<a name="checking-a-link-before-showing-the-form"></a>
### 在显示表单前检查链接

用户可能打开一个已过期或已使用过的链接。为了在他们输入新密码之前给出提示，请在重置页面的处理器中调用 `auth.ValidateResetToken`。它会返回匹配的用户或 `nil`，且不会消耗重置令牌：

```go
func ShowResetPassword(r *web.Request) *web.Response {
	token, email := r.PathValue("token"), r.URL.Query().Get("email")

	user, err := auth.ValidateResetToken[models.User](r, email, token)
	if err != nil {
		return web.Fail(err)
	}
	if user == nil {
		return inertia.Render("auth/ResetLinkExpired")
	}

	return inertia.Render("auth/ResetPassword", inertia.Props{"token": token, "email": email})
}
```

<a name="customizing-the-reset-email"></a>
## 自定义重置邮件

默认情况下，Laravel 使用内置的 `auth.ResetPasswordEmail` mailable 发送密码重置链接，它的主题是 "Reset your password"，并使用 Laravel 的[邮件布局](/go/docs/mail#customizing-the-layout)渲染。

如果你不想编写自己的 mailable，又想调整邮件的措辞，请运行 `vendor:publish`，指定 `auth` 命名空间和视图的名称：

```shell
laravel vendor:publish auth reset-password
```

该命令会把 Laravel 的视图复制到 `resources/views/vendor/auth/reset-password.html`。修改该文件以符合你的品牌风格，此后 Laravel 每次发送重置邮件时都会渲染你的副本。该视图会收到 `.URL`（重置链接）和 `.Minutes`（有效期）。

要更改主题，或发送你自己的 [mailable](/go/docs/mail#writing-mailables)，例如按名字问候用户的 `mails.ResetPassword` 邮件，请调用 `auth.SendResetLinkWith` 代替 `SendResetLink`。它会生成重置令牌，并把用户及其重置链接传给你的函数，这样你可以自行排队邮件。与 `SendResetLink` 一样，只有当该邮箱属于一位在过去一分钟内没有请求过链接的用户时，它才会调用你的函数：

```go
err := auth.SendResetLinkWith(
	r,
	form.Email,
	func(ctx context.Context, user *models.User, link string) error {
		return mail.To(user).Queue(ctx, mails.ResetPassword{Name: user.Name, Link: link})
	},
)
```

由于重置链接可以更改用户密码，请不要把它留在日志和未加密的存储中。应通过 `mail.To(..).Queue(..)` 排队邮件，它会加密排队邮件，而不要把链接放进普通的[队列任务](/go/docs/queues)。

<a name="testing"></a>
## 测试

要测试密码重置，先为你的应用准备一个[邮件伪造](/go/docs/mail#testing)，从排队的 `auth.ResetPasswordEmail` 中的链接读取重置令牌，再用它提交重置表单：

```go
package feature_test

import (
	"net/url"
	"strings"
	"testing"

	"go.laravel.com/auth"
	"go.laravel.com/mailtest"

	"app/database/factories"
	"app/tests"
)

func TestUsersCanResetTheirPassword(t *testing.T) {
	client := tests.New(t)
	emails := mailtest.New(client)
	user := client.Create(factories.User)

	client.Post("/forgot-password", url.Values{"email": {user.Email}}).AssertRedirect("/")

	sent := emails.Queued[auth.ResetPasswordEmail]()
	link, _ := url.Parse(sent[0].Mailable.URL)
	token := strings.TrimPrefix(link.Path, "/reset-password/")

	client.Post("/reset-password", url.Values{
		"token":                 {token},
		"email":                 {user.Email},
		"password":              {"new-password"},
		"password_confirmation": {"new-password"},
	}).AssertRedirect("/login")
}
```
