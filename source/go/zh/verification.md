# 邮箱验证

- [简介](#introduction)
- [设置验证](#setting-up-verification)
- [发送验证链接](#sending-verification-links)
- [验证邮箱](#verifying-the-email)
- [要求验证邮箱](#requiring-a-verified-email)
- [修改用户邮箱](#changing-the-email)
- [自定义验证邮件](#customizing-the-verification-email)
- [测试](#testing)

<a name="introduction"></a>
## 简介

许多 Web 应用要求用户在使用敏感功能或接收事务性邮件之前先确认邮箱地址。例如，商店可能允许新用户立即浏览，但要等到他们验证地址之后才能付款。Laravel 可以向用户发送带有签名的验证链接邮件，在用户打开链接时检查它，并把未验证用户挡在你选择的路由之外，而路由和页面仍由你的应用负责。

在开始之前，请先配置[认证](/go/docs/authentication)，让用户能够登录。

<a name="setting-up-verification"></a>
## 设置验证

Laravel 从 `User` 模型的 `Email` 字段读取用户地址，从 `EmailVerifiedAt` 字段读取验证时间，并在用户验证时设置 `email_verified_at` 列。新应用已经在 `models/user.go` 的 `User` 中包含这两个字段，它们的 `users` 迁移会创建可为空的 `email_verified_at` 列：

```go
package models

import "time"

type User struct {
	ID              int64      `json:"id"`
	Email           string     `json:"email"`
	EmailVerifiedAt *time.Time `json:"email_verified_at"`
	// ...
}
```

Laravel 通过[邮件](/go/docs/mail)系统把验证链接发送到 `User` 模型的 `MailAddress` 方法返回的地址。请按邮件指南中关于[收件人](/go/docs/mail#recipients)的部分所述，把这个方法加入 `models/user.go` 中的 `User` 模型：

```go
func (u User) MailAddress() mail.Address {
	return mail.Address{Name: u.Name, Email: u.Email}
}
```

邮箱验证需要在 `routes/web.go` 中 `Authenticate` 之后提供三个路由：要求用户检查收件箱的提示页面、发送新验证邮件的路由，以及处理用户点击的链接的路由。请对重发和验证路由限流，避免一个用户刷爆自己的收件箱，也避免有人猜测链接。请为每个限流器分配自己的[桶](/go/docs/rate-limiting#throttling-routes)，这样请求了六次新链接的用户仍然可以打开最新的那个：

```go
import (
	"go.laravel.com/auth"
	"go.laravel.com/middleware"
	"go.laravel.com/routing"

	"app/handlers/verification"
)

route.Middleware(auth.Authenticate{}).Group(func(route *routing.Router) {
	route.Get("/email/verify", verification.Notice).Name("verification.notice")

	route.Post("/email/verification-notification", verification.Resend).
		Middleware(middleware.ThrottlePerMinute(6).WithBucket("verification-resend"))

	route.Get("/email/verify/{id}/{hash}", verification.Verify).Name("verification.verify").
		Middleware(middleware.ThrottlePerMinute(6).WithBucket("verification-verify"))
})
```

Laravel 按[名称](/go/docs/authentication#naming-pages)查找提示页面和验证路由，因此请把它们命名为 `verification.notice` 和 `verification.verify`。每个验证链接都会在 `{id}` 和 `{hash}` 参数中携带用户 ID 及其邮箱地址的哈希，因此 `verification.verify` 路由需要这两个参数。如果缺少其中任何一个，应用会拒绝启动并报告缺失的参数。

<a name="sending-verification-links"></a>
## 发送验证链接

用户注册后应立即发送第一封链接，只需把新用户传给 `auth.SendVerificationLink`。下面这个注册处理器会创建用户、让其登录并发送链接：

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

	if err := auth.SendVerificationLink(r, &user); err != nil {
		return web.Fail(err)
	}

	return web.RedirectRoute("dashboard")
}
```

`SendVerificationLink` 会[排队](/go/docs/mail#queueing-mail)一封带有签名链接的 `auth.VerificationEmail`，链接有效期为 60 分钟，因此请求不必等待你的邮件服务商，而由工作进程发送。如果用户的邮箱已经验证，它什么也不做。

邮件可能丢失，链接也会过期，因此提示页面上有一个请求新链接的表单，它会 POST 到 `Resend` 处理器。如果用户已经验证了邮箱（例如在另一个标签页中），这两个处理器都会把他们送到原本想去的页面：

```go
package verification

import (
	"go.laravel.com/auth"
	"go.laravel.com/inertia"
	"go.laravel.com/web"

	"app/models"
)

func Notice(r *web.Request) *web.Response {
	user := r.User[models.User]()
	if user.EmailVerifiedAt != nil {
		return auth.RedirectIntended("/dashboard")
	}

	return inertia.Render("auth/VerifyEmail", inertia.Props{"email": user.Email})
}

func Resend(r *web.Request) *web.Response {
	user := r.User[models.User]()
	if user.EmailVerifiedAt != nil {
		return auth.RedirectIntended("/dashboard")
	}

	if err := auth.SendVerificationLink(r, user); err != nil {
		return web.Fail(err)
	}

	inertia.Flash(r, "status", "We've sent you a new verification link.")

	return web.Back()
}
```

Inertia 页面会在 `flash` 字段中收到闪存消息，因此 `Resend` 在重定向之前用 [`inertia.Flash`](/go/docs/inertia#flash-data) 闪存其状态。

<a name="verifying-the-email"></a>
## 验证邮箱

用户打开链接时，会运行你的 `verification.verify` 路由的处理器。请在那里调用 `auth.VerifyEmail`：

```go
func Verify(r *web.Request) *web.Response {
	if _, err := auth.VerifyEmail[models.User](r); err != nil {
		return web.Fail(err)
	}

	inertia.Flash(r, "status", "Your email is verified.")

	return auth.RedirectIntended("/dashboard")
}
```

`VerifyEmail` 会检查链接没有被篡改或过期，并且 Laravel 是把它发送给当前已登录用户的当前地址。然后它把用户的 `email_verified_at` 设置为当前时间，并返回该用户。同一个用户打开同一链接两次会得到相同的结果。

`VerifyEmail` 在三种情况下会拒绝无效请求：

- 访客会先被送到登录页面；登录后，[`RedirectIntended`](/go/docs/authentication#attempting-a-login) 会把他们带回该链接。
- 已过期或被篡改的链接会返回 `403`，其中包装了 [`urls.ErrExpired` 或 `urls.ErrInvalidSignature`](/go/docs/urls#responding-to-invalid-signed-routes)。
- Laravel 发送给其他用户、或发送给用户已不再拥有的地址的链接会返回 `auth.ErrInvalidVerificationLink`，即一个显示 "This verification link is invalid." 的 `403`。

与其为过期或无效链接显示 `403` 错误页面，你可以在处理器内部用 `errors.Is` 检查错误，并带着状态消息把用户送回到提示页面：

```go
import (
	"errors"

	"go.laravel.com/auth"
	"go.laravel.com/inertia"
	"go.laravel.com/urls"
	"go.laravel.com/web"

	"app/models"
)

func Verify(r *web.Request) *web.Response {
	_, err := auth.VerifyEmail[models.User](r)
	switch {
	case errors.Is(err, urls.ErrExpired), errors.Is(err, urls.ErrInvalidSignature),
		errors.Is(err, auth.ErrInvalidVerificationLink):
		inertia.Flash(
			r,
			"status",
			"That verification link has expired or is invalid. Please request a new one.",
		)

		return web.RedirectRoute("verification.notice")
	case err != nil:
		return web.Fail(err)
	}

	inertia.Flash(r, "status", "Your email is verified.")

	return auth.RedirectIntended("/dashboard")
}
```

你也可以通过[自行渲染错误](/go/docs/errors#rendering-errors)为所有路由处理这些错误。

<a name="requiring-a-verified-email"></a>
## 要求验证邮箱

有些页面（例如账单页面）应当等到用户验证邮箱之后才可访问。`auth.RequireVerifiedEmail` 中间件只放行已验证的用户。请把它放在 `Authenticate` 之后，因为它需要一个已登录用户：

```go
route.Middleware(auth.Authenticate{}, auth.RequireVerifiedEmail{}).Group(func(route *routing.Router) {
	route.Get("/billing", billing.Show)
})
```

`RequireVerifiedEmail` 会把未验证用户重定向到你的 `verification.notice` 页面。一旦他们打开链接，`Verify` 处理器中的 `RedirectIntended` 就会把他们送回最初请求的页面。期望 JSON 的请求则会收到 `403`。

要在你自己的代码中检查用户是否已验证邮箱，请检查他们的 `EmailVerifiedAt` 字段：

```go
if user.EmailVerifiedAt == nil {
	// ...
}
```

<a name="changing-the-email"></a>
## 修改用户邮箱

每当用户修改邮箱地址时，都要在同一次更新中清除 `email_verified_at`，并向新地址发送新的验证链接：

```go
package profile

import (
	"go.laravel.com/auth"
	"go.laravel.com/db"
	"go.laravel.com/model"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"

	"app/models"
)

type UpdateEmail struct {
	Email string `json:"email" transform:"lowercase"`
}

func (f *UpdateEmail) Rules(r *web.Request) (validation.Rules, error) {
	return validation.For(f,
		rule.Field(&f.Email,
			rule.Required,
			rule.Email,
			model.Unique[models.User]().Ignore(r.User[models.User]()),
		),
	), nil
}

func UpdateEmailAddress(r *web.Request) *web.Response {
	form, err := r.Validate[UpdateEmail]()
	if err != nil {
		return web.Fail(err)
	}

	user := r.User[models.User]()
	if err := model.Update(r, user, db.Values{
		"email":             form.Email,
		"email_verified_at": nil,
	}); err != nil {
		return web.Fail(err)
	}

	if err := auth.SendVerificationLink(r, user); err != nil {
		return web.Fail(err)
	}

	return web.Back()
}
```

`model.Update` 也会设置用户的 `Email` 和 `EmailVerifiedAt` 字段，因此 `SendVerificationLink` 看到的是一个未验证用户，并向新地址发送链接。发送到之前地址的任何链接都会立即失效，因为每个链接都是基于用户当前邮箱地址计算哈希的。

<a name="customizing-the-verification-email"></a>
## 自定义验证邮件

默认情况下，Laravel 使用 `auth.VerificationEmail` mailable 发送验证链接，其主题为 "Verify your email address"，并使用 Laravel 的[邮件组件](/go/docs/mail#mail-components)渲染。

如果不想编写自己的 mailable，又想修改邮件的措辞（例如添加一句说明验证后可以解锁什么），请用 `vendor:publish` 把 Laravel 的 `auth::verify-email` 视图复制到你的应用中：

```shell
laravel vendor:publish auth verify-email
```

该命令会写入 `resources/views/vendor/auth/verify-email.html`。编辑该文件以符合你的品牌，Laravel 在发送验证邮件时就会渲染你的副本。该视图会收到签名链接 `.URL` 以及链接有效分钟数 `.Minutes`：

```html
{{template "mail::layout" .}}

{{define "content"}}
<h1>Welcome to {{config.App.Name}}!</h1>
<p>Confirm your email address to start your free trial.</p>
{{template "mail::button" (dict "Label" "Confirm my email" "URL" .URL)}}
<p>This link expires in {{.Minutes}} minutes.</p>
{{end}}
```

要发送你自己的 [mailable](/go/docs/mail#writing-mailables)，例如使用其他主题的邮件，请在你原本调用 `SendVerificationLink` 的地方调用 `auth.SendVerificationLinkWith`。它接收一个函数，该函数接收用户及其签名链接。下面这个 `VerifyYourEmail` mailable 会按名字问候用户，并渲染 `resources/views/mails/verify-your-email.html`：

```go
import (
	"context"

	"go.laravel.com/auth"
	"go.laravel.com/inertia"
	"go.laravel.com/mail"
	"go.laravel.com/web"

	"app/models"
)

type VerifyYourEmail struct {
	Name string
	URL  string
}

func (m VerifyYourEmail) Build() mail.Message {
	return mail.Message{
		Subject: "Confirm your email address",
		View:    "mails.verify-your-email",
		Data:    m,
	}
}

func Resend(r *web.Request) *web.Response {
	user := r.User[models.User]()
	if user.EmailVerifiedAt != nil {
		return auth.RedirectIntended("/dashboard")
	}

	err := auth.SendVerificationLinkWith(
		r,
		user,
		func(ctx context.Context, user *models.User, link string) error {
			return mail.To(user).Queue(ctx, VerifyYourEmail{Name: user.Name, URL: link})
		},
	)
	if err != nil {
		return web.Fail(err)
	}

	inertia.Flash(r, "status", "We've sent you a new verification link.")

	return web.Back()
}
```

与 `SendVerificationLink` 一样，`SendVerificationLinkWith` 只会为尚未验证邮箱的用户调用你的函数。如果要在其他邮件（例如欢迎邮件）中无条件放入该链接，请调用 `auth.VerificationLink(r, user)`，它会返回该链接。

<a name="testing"></a>
## 测试

要测试邮箱验证，请为你的应用提供[邮件伪造](/go/docs/mail#testing)，从排队的 `auth.VerificationEmail` 中读取签名 `URL`，并以该用户身份访问它：

```go
package feature_test

import (
	"net/url"
	"testing"

	"go.laravel.com/auth"
	"go.laravel.com/mailtest"

	"app/database/factories"
	"app/tests"
)

func TestUsersCanVerifyTheirEmail(t *testing.T) {
	client := tests.New(t)
	emails := mailtest.New(client)
	user := client.Create(factories.User.State(factories.Unverified))

	client.ActingAs(&user).Post("/email/verification-notification", nil)

	sent := emails.Queued[auth.VerificationEmail]()
	if len(sent) != 1 {
		t.Fatalf("queued %d verification emails, want one", len(sent))
	}
	link, _ := url.Parse(sent[0].Mailable.URL)

	client.ActingAs(&user).Get(link.RequestURI()).AssertRedirect("/dashboard")
}
```

新应用中的 `User` [工厂](/go/docs/factories)会创建已验证邮箱的用户，因此测试已验证用户时使用 `client.Create(factories.User)`，测试未验证账户时使用 `factories.Unverified` 状态。
