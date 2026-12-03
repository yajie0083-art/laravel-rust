# 验证

- [简介](#introduction)
- [验证快速上手](#validation-quickstart)
    - [定义输入](#defining-the-input)
    - [处理请求](#handling-the-request)
    - [可选字段](#optional-fields)
    - [请求可以省略的字段](#fields-a-request-may-leave-out)
    - [转换输入字段](#transforming-input-fields)
    - [在字段首次失败时停止](#bail)
    - [验证响应](#validation-responses)
- [显示错误与旧输入](#errors-and-old-input)
    - [包含多个表单的页面](#pages-with-several-forms)
- [来自请求的授权与规则](#request-hooks)
    - [授权请求](#authorizing-the-request)
    - [从请求中添加规则](#adding-rules-from-the-request)
- [在处理器中验证](#validating-in-a-handler)
    - [在处理器中添加规则](#adding-rules-in-the-handler)
    - [在验证之后添加错误](#adding-errors-after-validation)
- [可用规则](#rules)
    - [文本与选项](#text-and-choices)
    - [大小与数字](#sizes-and-numbers)
    - [日期与时间](#dates-and-times)
    - [格式](#formats)
    - [存在性与接受](#presence-and-acceptance)
    - [数据库记录](#database-records)
    - [密码](#passwords)
    - [当前密码](#current-password)
    - [文件](#files)
- [条件规则](#conditional-rules)
- [嵌套对象](#nested-objects)
- [验证列表](#validating-lists)
    - [包含与去重](#contains-and-distinct)
- [自定义消息与标签](#custom-messages-and-labels)
- [自定义规则](#custom-rules)
    - [查询数据库](#querying-the-database)
- [在没有请求的情况下验证数据](#validating-data-without-a-request)
- [测试](#testing)

<a name="introduction"></a>
## 简介

验证让你在应用使用输入之前先检查收到的输入。例如，注册表单应当带上邮箱地址，API 客户端也不应该能订购 `-3` 件商品。在 Laravel 中，你用 Go 结构体描述期望的输入，并为它的字段指定规则。处理器通过一次调用从请求填充结构体，只有输入通过所有规则后才会继续执行。如果输入未通过验证，Laravel 会把用户重定向回表单，并向他们显示需要修正的地方。API 客户端则会收到一个列出错误的 JSON 响应。

Laravel 内置了针对文本、数字、日期、邮箱地址等格式、文件以及数据库记录的规则，你也可以编写自己的规则。要了解各部分如何配合，让我们看一个完整的表单验证示例。

<a name="validation-quickstart"></a>
## 验证快速上手

例如，假设你的应用允许用户撰写博客文章。在 `routes/web.go` 中，一个路由显示新建文章的表单，另一个路由在用户提交表单后保存文章：

```go
package routes

import (
	"go.laravel.com/config"
	"go.laravel.com/routing"

	"app/handlers/posts"
)

func Web(route *routing.Router, cfg *config.Config) {
	route.Get("/posts/create", posts.Create).Name("posts.create")
	route.Post("/posts", posts.Store).Name("posts.store")
}
```

<a name="defining-the-input"></a>
### 定义输入

接下来，在存放文章处理器的包中，用带 `json` 标签的结构体描述表单的输入，就像为 [`r.Bind`](/go/docs/requests#retrieving-input) 所做的那样。然后为结构体添加 `Rules` 方法，用 `validation.For` 和 `rule.Field` 把规则附加到它的字段上：

```go
package posts

import (
	"go.laravel.com/model"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"

	"app/models"
)

type StorePost struct {
	Title string `json:"title"`
	Body  string `json:"body"`
}

func (f *StorePost) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Title, rule.Required, rule.Max(255), model.Unique[models.Post]()),
		rule.Field(&f.Body, rule.Required),
	)
}
```

Laravel 按你书写的顺序检查每个字段的规则，并在读取输入和报告错误时，把每个字段指针与其 `json` 标签名对应起来。由于每个字段都通过结构体指针（`&f.Title`）引用，拼错的字段名会导致编译失败。要了解更多可用的规则，请查看[可用规则](#rules)。

你不需要为字段的 Go 类型添加规则，因为 Laravel 会替你检查类型。`string` 字段只接受文本，`int` 字段只接受整数。例如，`age=abc` 会以 "The age field must be an integer." 失败，并且该字段的其他规则不会运行。

<a name="handling-the-request"></a>
### 处理请求

现在在 `Store` 处理器中，用结构体的类型调用 `r.Validate`。`Validate` 会从请求填充结构体，并根据规则检查输入。如果输入未通过验证，`Validate` 会返回一个错误，你把它原样传给 `web.Fail`：

```go
package posts

import (
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
)

func Store(r *web.Request) *web.Response {
	form, err := r.Validate[StorePost]()
	if err != nil {
		return web.Fail(err)
	}

	post := models.Post{Title: form.Title, Body: form.Body}
	if err := model.Create(r, &post); err != nil {
		return web.Fail(err)
	}

	return web.RedirectRoute("posts.show", "post", post.ID)
}
```

`Store` 处理器的其余部分只在输入符合结构体并通过所有规则时才会运行。否则，`web.Fail` 会把用户连同错误一起送回表单，你的处理器永远不会创建文章。

请自己把你允许的每个字段复制到模型中，就像这个处理器对 `Title` 和 `Body` 所做的那样。你写的结构体字面量列出了请求唯一可以设置的列，因此用户无法在表单中添加 `is_admin=1` 来修改一个你从未展示给他们的列。不要把输入直接验证到模型结构体本身，因为那样请求就可能设置模型的每个字段。想了解更多，请查看模型指南中关于[从表单中取值](/go/docs/models#taking-values-from-a-form)的小节。

<a name="optional-fields"></a>
### 可选字段

如果用户可以留空某个字段，例如文章的摘要，就省略 `rule.Required`。Laravel 默认的 `TrimStrings` 和 `ConvertEmptyStrings` [中间件](/go/docs/middleware#laravels-default-middleware)会在验证运行之前把空的文本输入转换为 `null`。如果用户确实填写了该字段，字段的其他规则仍会检查该值：

```go
type StorePost struct {
	Title   string  `json:"title"`
	Excerpt *string `json:"excerpt"`
}

func (f *StorePost) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Title, rule.Required, rule.Max(255)),
		rule.Field(&f.Excerpt, rule.Max(500)),
	)
}
```

普通规则（例如 `Max` 和 `Date`）会跳过缺失、空白或为 `null` 的字段。当空值应当失败时，请添加 `rule.Required`。如果你的处理器需要区分用户留空的字段和空字符串，请把字段声明为指针，就像 `Excerpt` 那样。当用户留空该字段时，指针为 `nil`。

<a name="fields-a-request-may-leave-out"></a>
### 请求可以省略的字段

指针无法区分请求省略的字段和请求发送为空的字段。HTML 表单会发送每个字段，所以通常没有问题。JSON `PATCH` 请求，或者只发送变化内容的 Inertia 表单，会省略用户未触碰的字段。在这种情况下，缺失字段通常意味着「保留当前值」，而 `null` 意味着「清空它」。

把这些字段声明为 `validation.Sometimes[T]`。当请求省略某个字段时，它的 `Present` 为 `false`，验证会跳过它的所有规则，包括 `rule.Required`。当请求发送该字段时，`Present` 为 `true`，`Value` 保存发送的值，它的规则照常运行：

```go
package profile

import (
	"go.laravel.com/db"
	"go.laravel.com/model"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"

	"app/models"
)

type EditProfile struct {
	Name validation.Sometimes[string]  `json:"name"`
	Bio  validation.Sometimes[*string] `json:"bio"`
}

func (f *EditProfile) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Name, rule.Required, rule.Max(255)),
		rule.Field(&f.Bio, rule.Max(1000)),
	)
}

func Update(r *web.Request) *web.Response {
	form, err := r.Validate[EditProfile]()
	if err != nil {
		return web.Fail(err)
	}

	user := r.User[models.User]()
	if err := model.Update(r, user, db.Values{
		"name": form.Name,
		"bio":  form.Bio,
	}); err != nil {
		return web.Fail(err)
	}

	return web.Back()
}
```

| 请求 | `Name` | `Bio` |
| --- | --- | --- |
| 省略两个字段 | 不存在 | 不存在 |
| 将 `name` 发送为 `"Taylor"` | 存在，`"Taylor"` | 不存在 |
| 将 `bio` 发送为 `null` 或空白 | 不存在 | 存在，`nil` |
| 将 `name` 发送为 `null` 或空白 | 失败："The name field is required." | 不存在 |

因此，`Sometimes` 字段上的 `rule.Required` 意味着「如果发送了，就不能为空」。无法容纳 `null` 的字段（例如 `Sometimes[int]` 类型的数量）在请求发送 `null` 时会以必填规则失败，因为否则规则会跳过 `null`，而你的处理器会写入一个 `Min` 从未检查过的 `0`。如果 `null` 应当清空该字段，请把它声明为指针，就像 `Bio` 那样。你可以把 `Sometimes` 字段直接传入 [`db.Values`](/go/docs/models#updating-only-the-fields-a-request-sends)：Laravel 会写入请求发送的字段，省略未发送的字段。当你需要自己检查字段时，`Get` 会返回它的值以及请求是否发送了它。当 `Sometimes` 字段包含结构体时，缺失字段也会跳过该结构体的规则，因此 `Address` 的规则只在请求发送 `address` 时才适用。

<a name="transforming-input-fields"></a>
### 转换输入字段

有时你会希望在验证或存储之前规范化字段的大小写，例如把邮箱地址转换为小写，让数据库唯一索引不论用户如何输入都能匹配，或者把国家和优惠码转换为大写。你可以为输入结构体上的任意字符串字段添加 `transform:"lowercase"` 或 `transform:"uppercase"` 标签：

```go
package auth

import (
	"go.laravel.com/model"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"

	"app/models"
)

type RegisterUser struct {
	Name    string `json:"name"`
	Email   string `json:"email" transform:"lowercase"`
	Country string `json:"country" transform:"uppercase"`
}

func (f *RegisterUser) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Name, rule.Required, rule.Max(255)),
		rule.Field(&f.Email, rule.Required, rule.Email, model.Unique[models.User]()),
		rule.Field(&f.Country, rule.Required, rule.Size(2)),
	)
}
```

Laravel 在把请求绑定到结构体时运行 `transform` 标签，这发生在 `Rules`、验证规则和你的处理器看到该值之前。如果用户提交 `Taylor@Example.com`，`model.Unique` 会以 `taylor@example.com` 查询数据库，你的处理器收到的也是 `taylor@example.com`。当浏览器表单验证失败时，旧输入会保留用户最初输入的内容。

`transform` 标签支持 `string` 字段（以及自定义的字符串类型），也支持指针、`validation.Sometimes`、切片、数组和字符串映射。它适用于 `r.Validate`、`r.Bind`、`r.Query` 以及它们的 `*Into` 变体。如果希望某个字段在每个请求中都被转换，无论由哪个结构体绑定，请改用带 [`r.Transform`](/go/docs/requests#transforming-input) 的中间件。

<a name="bail"></a>
### 在字段首次失败时停止

有时你会希望在字段首次失败后就停止检查，例如跳过对一个已经过长的标题的数据库查询。为此，把 `rule.Bail` 放在字段规则的第一位。在这个示例中，如果标题超过 255 个字符，`Unique` 规则就不会查询数据库：

```go
rule.Field(&f.Title,
	rule.Bail,
	rule.Required,
	rule.Max(255),
	model.Unique[models.Post](),
)
```

`Bail` 只停止它自己的字段。其他字段会继续验证，因此用户仍能看到每个需要修正的字段。当[存在性规则](#presence-and-acceptance)（例如 `rule.Required`）失败时，即使没有 `Bail`，Laravel 也会跳过该字段其余的规则。

<a name="validation-responses"></a>
### 验证响应

当验证失败且你把错误传给 `web.Fail` 时，Laravel 会根据请求的种类作出响应：

- `web` 组中路由上的浏览器表单会收到一个指回上一页的重定向。错误和已提交的输入会存入会话，因此表单可以[显示它们](#errors-and-old-input)。
- [Inertia](/go/docs/inertia#validation-errors) 表单会收到同样的重定向，页面在其 `errors` prop 中接收错误。
- [期望 JSON](/go/docs/requests#content-negotiation)的请求，或 `api` 组中的路由，会收到 `422 Unprocessable Content`，错误以 JSON 返回。
- 没有会话的路由上，浏览器请求无法通过重定向携带错误，因此会收到 `422` 错误页面。

JSON 响应包含一个 `message`，其中有第一个错误以及其余错误的数量，还包含一个 `errors` 对象，其中有每个字段的消息。嵌套字段的键使用点号：

```json
{
    "message": "The title field is required. (and 1 more error)",
    "errors": {
        "title": ["The title field is required."],
        "author.name": ["The author.name field is required."]
    }
}
```

<a name="errors-and-old-input"></a>
## 显示错误与旧输入

当 Web 路由上的验证失败时，Laravel 会把用户连同验证错误一起重定向回去，这样你的页面就可以在每个字段旁边显示它们，或者在表单上方以摘要形式显示。

#### Inertia

如果你的应用使用 [Inertia](/go/docs/inertia#validation-errors)，Laravel 会自动填充页面的 `errors` prop，同时保持用户的输入不变。Inertia 的 `<Form>` 组件通过它的 render prop 暴露 `errors`，因此你可以显示单个字段的消息，或者遍历表单上的每个错误：

```tsx
import { Form } from "@inertiajs/react";

export default function CreatePost() {
    return (
        <Form action="/posts" method="post">
            {({ errors }) => (
                <>
                    {Object.keys(errors).length > 0 && (
                        <ul className="errors">
                            {Object.entries(errors).map(([field, message]) => (
                                <li key={field}>{message}</li>
                            ))}
                        </ul>
                    )}

                    <label htmlFor="title">Title</label>
                    <input id="title" name="title" />
                    {errors.title && <p className="error">{errors.title}</p>}
                </>
            )}
        </Form>
    );
}
```

#### 模板

渲染服务端[视图](/go/docs/views)时，Laravel 会把错误和已提交的输入闪存到会话中，供下一次请求使用。使用 `error` 读取字段的第一个错误，使用 `old` 用用户输入的内容把字段填回去：

```html
<!-- resources/views/posts/create.html -->

<form method="POST" action="{{route "posts.store"}}">
    {{csrfField}}

    <label for="title">Title</label>
    <input id="title" name="title" value="{{old "title"}}">

    {{with error "title"}}<p class="error">{{.}}</p>{{end}}

    <button>Publish</button>
</form>
```

视图从会话中读取错误和旧输入，因此显示表单的处理器不需要把它们传给视图：

```go
func Create(r *web.Request) *web.Response {
	return web.View("posts.create", nil)
}
```

`old` 的第二个参数是默认值，编辑表单用它提供记录的当前值，例如 `{{old "title" .Post.Title}}`。在用户提交表单之前，字段显示该值；提交失败后，则显示用户输入的内容。

你的视图也可以用 `errors` 读取所有错误，顺序与表单结构体声明字段的顺序一致。要在表单上方列出每条消息，可以遍历字段及其消息：

```html
{{with errors}}
    <ul class="errors">
        {{range .}}{{range .Messages}}<li>{{.}}</li>{{end}}{{end}}
    </ul>
{{end}}
```

要查看一个会显示自身错误的完整表单（包括选择菜单和复选框），请查看模板指南中关于[验证错误与旧输入](/go/docs/templates#validation-errors-and-old-input)的小节。

如果你在处理器中需要错误或旧输入，`r.Session().Errors("")` 返回错误，`r.Session().OldInput("title")` 返回字段提交的值以及请求是否发送了它。

旧输入永远不会包含密码或上传的文件，因此用户需要重新输入这些内容。Laravel 会排除任何名为 `password`、`password_confirmation` 或 `current_password` 的字段。要让其他字段（例如卡号）不进入会话，请把它们列在 [`DontFlash`](/go/docs/errors#keeping-input-out-of-old-input) 中。

<a name="pages-with-several-forms"></a>
### 包含多个表单的页面

当页面上有两个使用相同字段的表单时，例如登录表单和注册表单都有 `email` 字段，请给每个表单的错误一个独立的错误包，以便把它们区分开。使用 `r.ValidateIn` 和错误包的名称进行验证：

```go
form, err := r.ValidateIn[Login]("login")
if err != nil {
	return web.Fail(err)
}
```

#### Inertia

Inertia 页面会在错误包名称下接收命名错误包的错误，例如 `errors.login.email`。把 `errorBag` 传给 `<Form>`，这样它的 `errors` render prop 就会自动限定到该表单：

```tsx
import { Form } from "@inertiajs/react";

export default function LoginForm() {
    return (
        <Form action="/login" method="post" errorBag="login">
            {({ errors }) => (
                <>
                    {Object.keys(errors).length > 0 && (
                        <ul className="errors">
                            {Object.entries(errors).map(([field, message]) => (
                                <li key={field}>{message}</li>
                            ))}
                        </ul>
                    )}

                    <label htmlFor="email">Email</label>
                    <input id="email" name="email" type="email" />
                    {errors.email && <p className="error">{errors.email}</p>}
                </>
            )}
        </Form>
    );
}
```

#### 模板

在模板中，把错误包的名称传给 `error` 或 `errors`，即可读取该表单的消息。不传名称时，它们读取默认错误包，也就是 `r.Validate` 放置错误的地方：

```html
{{with error "email" "login"}}<p class="error">{{.}}</p>{{end}}
```

要列出命名表单的每条消息，请把错误包的名称传给 `errors`：

```html
{{with errors "login"}}
    <ul class="errors">
        {{range .}}{{range .Messages}}<li>{{.}}</li>{{end}}{{end}}
    </ul>
{{end}}
```

错误包区分的是消息，而不是旧输入，因此当同一页面上的两个表单都用 `old` 恢复值时，请使用不同的字段名。

#### 限定处理器错误

处理器在 `r.ValidateIn` 之后报告的其他错误会进入同一个错误包。例如，当 `auth.Attempt` 拒绝登录表单的密码，或者[速率限制](/go/docs/rate-limiting)的 `On` 方法把过多尝试转换为错误时，消息会落在 `login` 错误包中，与表单的其他错误并列。

#### 动态表单名称

当页面为每个条目重复一个表单时，例如为每条评论提供一个内联编辑表单，请包含一个隐藏的 `_form` 输入，名称唯一，例如 `comment-42`。`r.Validate` 会自动把 `_form` 用作错误包，并把它排除在旧输入之外。JSON 响应不会指定错误包名称。

<a name="request-hooks"></a>
## 来自请求的授权与规则

有时表单需要的不仅仅是固定规则。例如，重命名团队的表单应当检查用户是否有权重命名它，而某条规则可能取决于发起请求的人。为了把这类逻辑放在表单规则旁边，而不是放在每个验证该表单的处理器中，可以为表单类型添加 `Authorize` 方法、接收请求的 `Rules` 方法，或者两者都添加。

`Validate` 会先调用 `Authorize`，然后绑定输入，输入绑定完成后再调用 `Rules`。假设每个 `User` 都有一个 `IsAdmin` 标志和一个 `IsPremium` 套餐。只有管理员可以重命名他们的团队，高级套餐的团队可以使用更长的名称：

```go
package teams

import (
	"go.laravel.com/auth"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"

	"app/models"
)

type UpdateTeam struct {
	Name string `json:"name"`
}

func (UpdateTeam) Authorize(r *web.Request) error {
	user := r.User[models.User]()

	return auth.Allow(user != nil && user.IsAdmin)
}

func (f *UpdateTeam) Rules(r *web.Request) (validation.Rules, error) {
	limit := 50
	if user := r.User[models.User](); user != nil && user.IsPremium {
		limit = 255
	}

	return validation.For(f,
		rule.Field(&f.Name, rule.Required, rule.Max(limit)),
	), nil
}

func Update(r *web.Request) *web.Response {
	form, err := r.Validate[UpdateTeam]()
	if err != nil {
		return web.Fail(err)
	}

	// 只有管理员能到达这里，且名称符合他们的套餐...

	return web.Back()
}
```

这两个方法都是可选的，一个表单只有一个 `Rules` 方法，它可以接收请求，也可以不接收参数。当 `Rules` 无法构建规则时（例如查询失败），它会返回错误，`Validate` 也会返回该错误。

<a name="authorizing-the-request"></a>
### 授权请求

`Authorize` 在验证之前运行。如果它返回错误，`Validate` 会直接返回该错误而不验证输入，因此提交表单的陌生人会看到 `403`，而不是验证错误。`auth.Allow(false)` 会以 `403` 和消息 "This action is unauthorized." 失败。

要告诉用户你拒绝请求的原因，请返回带自定义消息的 `auth.Deny`。例如，这个表单只允许团队所有者重命名团队，它从路由的 `{team}` 参数中查找团队：

```go
func (RenameTeam) Authorize(r *web.Request) error {
	team, err := model.FromRoute[models.Team](r, "team")
	if err != nil {
		return err
	}

	user := r.User[models.User]()
	if user == nil || user.ID != team.OwnerID {
		return auth.Deny("Only the team's owner can rename it.")
	}

	return nil
}
```

如果任何已登录用户都可以提交表单，例如评论表单，请返回 `auth.Authenticated(r)`。访客会收到与 [`auth.Authenticate` 中间件](/go/docs/authentication#redirecting-guests)相同的响应：重定向到登录页面，或者对期望 JSON 的请求返回 `401`：

```go
func (StoreComment) Authorize(r *web.Request) error {
	return auth.Authenticated(r)
}
```

<a name="authorizing-with-a-policy"></a>
#### 使用策略授权

当由[策略](/go/docs/authorization)决定谁可以提交表单时，在 `Authorize` 中返回 `auth.Authorize` 和策略的能力。在诸如 `PUT /posts/{post}` 的路由上，先查找文章，然后检查当前用户是否可以更新它：

```go
func (UpdatePost) Authorize(r *web.Request) error {
	post, err := model.FromRoute[models.Post](r, "post")
	if err != nil {
		return err
	}

	return auth.Authorize(r, policies.UpdatePost(&post))
}
```

拒绝时会得到策略的响应，例如带其消息的 `403`。想了解更多，请查看授权指南中关于[授权表单](/go/docs/authorization#authorizing-a-form)的小节。

<a name="adding-rules-from-the-request"></a>
### 从请求中添加规则

有时规则需要 URL 中指定的记录。例如，假设客户通过 `POST /products/{product}/orders` 订购商品，每个 `Product` 都有一个 `Stock` 字段。订单请求的数量不应超过商品的库存。要在 `Rules` 方法中查找商品，请用路由参数的名称调用 `model.FromRoute`：

```go
package orders

import (
	"go.laravel.com/model"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"

	"app/models"
)

type StoreOrder struct {
	Quantity int `json:"quantity"`
}

func (f *StoreOrder) Rules(r *web.Request) (validation.Rules, error) {
	product, err := model.FromRoute[models.Product](r, "product")
	if err != nil {
		return validation.Rules{}, err
	}

	return validation.For(f,
		rule.Field(&f.Quantity, rule.Required, rule.Min(1), rule.Max(product.Stock)),
	), nil
}
```

如果没有商品的 ID 与 URL 中的一致，请求会得到 `404`。

`Rules` 也可以读取表单自身的字段，因为 `Validate` 在调用 `Rules` 之前已经绑定了输入。例如，一个可用性监控表单对 HTTP 监控把目标当作 URL 检查，对 ping 监控则当作主机名检查：

```go
type StoreMonitor struct {
	Kind   string `json:"kind"`
	Target string `json:"target"`
}

func (f *StoreMonitor) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Kind, rule.Required, rule.In("http", "ping")),
		rule.Field(&f.Target,
			rule.Required,
			rule.When(f.Kind == "http", rule.URL),
			rule.When(f.Kind != "http", rule.Regex(`^[A-Za-z0-9.-]+$`)),
		),
	)
}
```

<a name="validating-in-a-handler"></a>
## 在处理器中验证

大多数处理器会把验证错误传给 `web.Fail`。如果你希望自行决定验证失败时会发生什么，可以用 `errors.AsType` 查找 `*web.InputError`。例如，页面侧边栏中的优惠券表单可能希望把购物者送到购物车，而不是返回上一页。这个处理器会闪存错误和输入，然后重定向到 `/cart`：

```go
package coupons

import (
	"errors"

	"go.laravel.com/web"
)

func Apply(r *web.Request) *web.Response {
	form, err := r.Validate[ApplyCoupon]()

	if invalid, ok := errors.AsType[*web.InputError](err); ok {
		return web.Redirect("/cart").WithErrors(invalid).WithInput()
	}
	if err != nil {
		return web.Fail(err)
	}

	// 使用 form 应用优惠券...

	return web.Redirect("/cart")
}
```

`InputError` 的 `Fields` 保存字段错误，它的 `Bag` 指定表单的[错误包](#pages-with-several-forms)。把 `WithErrors` 链式调用到重定向上，会把这些错误闪存到会话中供下一次请求使用。任何其他错误都意味着验证无法完成，例如 [`Unique` 规则](#database-records)期间数据库中断。请把该错误传给 `web.Fail`，让 Laravel 报告它。

<a name="adding-rules-in-the-handler"></a>
### 在处理器中添加规则

有时规则需要一个只有处理器才有的值，例如处理器加载的团队。为表单添加一个未导出的字段来保存该值，在结构体值上设置该字段，然后把它的指针传给 `r.ValidateInto`。绑定输入不会改动未导出的字段，因此 `Rules` 会读取你设置的值。例如，这个表单在检查名称唯一时忽略团队自身的行：

```go
package teams

import (
	"go.laravel.com/model"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"

	"app/models"
)

type RenameTeam struct {
	Name string `json:"name"`
	team models.Team
}

func (f *RenameTeam) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Name,
			rule.Required,
			rule.Max(255),
			model.Unique[models.Team]().Ignore(f.team),
		),
	)
}

func Rename(r *web.Request) *web.Response {
	team, err := model.FromRoute[models.Team](r, "team")
	if err != nil {
		return web.Fail(err)
	}

	form := RenameTeam{team: team}
	if err := r.ValidateInto(&form); err != nil {
		return web.Fail(err)
	}

	// 重命名团队...

	return web.Back()
}
```

`ValidateInto` 仍然会先运行表单的 `Authorize` 方法。如果验证失败，Laravel 会把浏览器重定向回表单，并带上错误和用户的输入；对 API 客户端则返回列出错误的 `422` JSON 响应。（`ValidateInInto` 为命名错误包提供了相同的指针形式。）

<a name="adding-errors-after-validation"></a>
### 在验证之后添加错误

规则一次只检查一个字段，因此无法表达应用业务逻辑的每一部分。例如，酒店房间是否空闲取决于客人选择的两个日期，以及数据库中已有的预订。

对于这类检查，先用规则验证能验证的部分，然后在处理器中完成其余部分。如果输入未通过你的检查，请返回带字段和消息的 `web.Invalid`。用户会得到与验证失败相同的响应：带着错误和用户输入重定向回表单，或者对 API 客户端返回 `422` JSON 响应：

```go
package bookings

import (
	"go.laravel.com/date"
	"go.laravel.com/model"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"

	"app/models"
)

type StoreBooking struct {
	RoomID   int64     `json:"room_id"`
	StartsOn date.Date `json:"starts_on"`
	EndsOn   date.Date `json:"ends_on"`
}

func (f *StoreBooking) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.RoomID, rule.Required, model.Exists[models.Room]()),
		rule.Field(&f.StartsOn, rule.Required),
		rule.Field(&f.EndsOn, rule.Required, rule.After(&f.StartsOn)),
	)
}

func Store(r *web.Request) *web.Response {
	form, err := r.Validate[StoreBooking]()
	if err != nil {
		return web.Fail(err)
	}

	taken, err := model.Query[models.Booking]().
		WhereEq("room_id", form.RoomID).
		WhereLt("starts_on", form.EndsOn).
		WhereGt("ends_on", form.StartsOn).
		Exists(r)
	if err != nil {
		return web.Fail(err)
	}

	if taken {
		return web.Invalid("starts_on", "The room is already booked for some of those dates.")
	}

	// 存储预订...

	return web.RedirectRoute("bookings.index")
}
```

要给嵌套字段添加错误，请用字段的路径命名，各层级之间用点号分隔，例如 `items.0.quantity`。

如果你希望边检查边收集错误，可以声明一个 `validation.Errors`，并针对发现的每个问题调用 `Add`，传入字段路径和消息。一个字段可以有多条消息。把收集到的错误传给 `web.InvalidErrors`，Laravel 会带着你添加的每个错误把用户重定向回表单，或者对 API 客户端返回列出这些错误的 `422` JSON 响应。

例如，这个处理器针对每个订单条目检查其商品的库存：

```go
func Store(r *web.Request) *web.Response {
	form, err := r.Validate[StoreOrder]()
	if err != nil {
		return web.Fail(err)
	}

	var invalid validation.Errors
	for i, item := range form.Items {
		product, err := model.Find[models.Product](r, item.ProductID)
		if err != nil {
			return web.Fail(err)
		}

		if item.Quantity > product.Stock {
			invalid.Add(
				fmt.Sprintf("items.%d.quantity", i),
				fmt.Sprintf("Only %d are left in stock.", product.Stock),
			)
		}
	}

	if len(invalid) > 0 {
		return web.InvalidErrors(invalid)
	}

	// 存储订单...

	return web.RedirectRoute("orders.index")
}
```

如果页面有[多个表单](#pages-with-several-forms)，请把错误的 `Bag` 设为表单的错误包，例如 `&web.InputError{Bag: "booking", Fields: invalid}`。

要验证查询字符串参数（例如会丢弃无效值的搜索过滤器，或者必需的 OAuth 回调参数），请使用 [`r.Query`](/go/docs/requests#query-string-input)。

<a name="rules"></a>
## 可用规则

下面的小节列出了 Laravel 内置的每条规则，并按每条规则检查的值的种类分组。这些规则位于 `go.laravel.com/validation/rule` 包中。带设置的规则以函数形式调用，例如 `rule.Max(100)`；不带设置的规则直接作为值使用，例如 `rule.Required`：

```go
func (f *StorePost) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Title, rule.Required, rule.Max(100)),
		rule.Field(&f.Status, rule.Required, rule.In("draft", "published")),
	)
}
```

大多数规则会跳过缺失、空白或为 `null` 的字段，因此请为必须有值的字段添加 `rule.Required`。

<a name="text-and-choices"></a>
### 文本与选项

| 规则 | 值满足以下条件时通过 |
| --- | --- |
| `Min(3)` | 至少 3 个字符的文本，用于 `string` 字段 |
| `Max(255)` | 至多 255 个字符的文本，用于 `string` 字段 |
| `In("draft", "published")` | 选项之一。列表中的每一项都是其中之一时通过 |
| `NotIn("admin", "root")` | 不是任何选项 |
| `Confirmed` | 与 `<name>_confirmation` 字段相同，例如 `password_confirmation` |
| `Same(&f.Email)` | 与另一个字段相同 |
| `Different(&f.Username)` | 与另一个字段不同 |
| `Alpha` | 只包含任意语言的字母，例如 `José` |
| `AlphaNum` | 任意语言的字母和数字 |
| `AlphaDash` | 任意语言的字母、数字、短划线和下划线 |
| `ASCII` | 只包含 ASCII 字符。可与 `AlphaDash` 一起用于 `jane_doe` 这样的用户名 |
| `Lowercase` | 已经是小写 |
| `Uppercase` | 已经是大写 |
| `StartsWith("+1", "+44")` | 以其中一个前缀开头 |
| `EndsWith(".jpg", ".png")` | 以其中一个后缀结尾 |
| `DoesntStartWith("_")` | 不以任何前缀开头 |
| `DoesntEndWith(".exe")` | 不以任何后缀结尾 |
| `Digits(4)` | 恰好 4 位数字 |
| `DigitsBetween(4, 6)` | 4 到 6 位数字 |
| `MinDigits(4)` | 至少 4 位数字 |
| `MaxDigits(6)` | 至多 6 位数字 |
| `String` | 文本，用于 `any` 类型的字段。`string` 字段已经内置此规则 |

长度按字符计算，而不是按字节，且上限包含边界。

`In` 和 `NotIn` 也接受枚举类型的常量，例如 `rule.In(StatusDraft, StatusPublished)`。这些规则按请求发送时的形式比较每个常量，因此没有 `MarshalText` 方法的 `int` 枚举接受 `0` 和 `1`。如果你的选项在一个 `[]string` 中，可以把切片展开传入 `In`，例如 `rule.In(kinds...)`。

<a name="sizes-and-numbers"></a>
### 大小与数字

| 规则 | 值满足以下条件时通过 |
| --- | --- |
| `Min(1)` | 至少为 1 |
| `Max(100)` | 至多为 100 |
| `Between(1, 99)` | 从 1 到 99，包含边界 |
| `Size(12)` | 恰好为 12 |
| `GT(&f.Minimum)` | 大于另一个字段 |
| `GTE(&f.Minimum)` | 大于或等于另一个字段 |
| `LT(&f.Price)` | 小于另一个字段 |
| `LTE(&f.Price)` | 小于或等于另一个字段 |
| `Decimal(2)` | 恰好有 2 位小数的数字 |
| `DecimalBetween(2, 4)` | 有 2 到 4 位小数的数字 |
| `MultipleOf(12)` | 12 的倍数 |
| `Numeric`、`Integer`、`Boolean` | 数字、整数或布尔值，用于 `any` 或 `string` 类型的字段 |

大小规则（`Min`、`Max`、`Between`、`Size`）以及比较规则按字段的 Go 类型来度量：`string` 按字符、数字按数值、切片或映射按条目数、上传文件按千字节。因此标题上的 `rule.Max(100)` 允许 100 个字符，而 `int` 上的则允许最大到 100。它们接受以文本形式发送的数字，例如表单的 `"12"`。例如，这个表单接受 1 到 100 件商品的订单，以及可选的 0 到 5 分评分：

```go
type StoreOrder struct {
	Quantity int      `json:"quantity"`
	Rating   *float64 `json:"rating"`
}

func (f *StoreOrder) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Quantity, rule.Required, rule.Min(1), rule.Max(100)),
		rule.Field(&f.Rating, rule.Between(0, 5)),
	)
}
```

<a name="comparing-numeric-fields"></a>
`GT`、`GTE`、`LT` 和 `LTE` 始终接受指向另一个字段的指针，而不是字面数字。固定上限请使用 `Min`、`Max` 或 `Between`。当另一个字段缺失时，比较会失败，因此如果客户端必须发送该字段，请为它添加 `rule.Required`：

```go
type PriceRange struct {
	Minimum int `json:"minimum"`
	Maximum int `json:"maximum"`
}

func (f *PriceRange) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Minimum, rule.Required, rule.Min(0)),
		rule.Field(&f.Maximum, rule.Required, rule.GTE(&f.Minimum)),
	)
}
```

<a name="decimal-places-and-multiples"></a>
#### 小数位与倍数

`Decimal` 按用户书写的位数计算小数位。使用 `rule.Decimal(2)` 时，`"12.50"` 通过，而 `"12"`、`"12.5"` 和 `"12.500"` 失败。`MultipleOf` 进行精确除法，不进行浮点数的舍入，因此 `rule.MultipleOf(0.01)` 会让 `"19.99"` 通过。如果价格不能为负，请添加 `rule.Min(0)`：

```go
package products

import (
	"go.laravel.com/numeric"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
)

type StoreProduct struct {
	Price    numeric.Decimal `json:"price"`
	Quantity int             `json:"quantity"`
}

func (f *StoreProduct) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Price, rule.Required, rule.Decimal(2), rule.Min(0)),
		rule.Field(&f.Quantity, rule.Required, rule.MultipleOf(12)),
	)
}
```

对于金额和其他精确数值，请把字段声明为 `numeric.Decimal` 而不是 `float64`。`Validate` 会把表单文本和 JSON 数字读入 `numeric.Decimal` 而不进行舍入，而 `float64` 字段会收到一个近似值。

<a name="dates-and-times"></a>
### 日期与时间

| 规则 | 值满足以下条件时通过 |
| --- | --- |
| `Date` | 真实的日历日期，例如 `2024-02-29` |
| `DateTime` | 带秒和 UTC 偏移的时间戳，例如 `2024-02-29T09:30:00Z` |
| `DateFormat("02/01/2006")` | 符合其中一种布局的文本 |
| `Timezone` | 时区名称，例如 `America/Chicago` |
| `After(&f.StartsOn)` | 晚于另一个字段的日期或时间，或晚于固定的 `date.Date` 或 `time.Time` |
| `AfterOrEqual(&f.StartsOn)` | 等于或晚于另一个字段的日期或时间，或等于或晚于固定的 `date.Date` 或 `time.Time` |
| `Before(&f.EndsOn)` | 早于另一个字段的日期或时间，或早于固定的 `date.Date` 或 `time.Time` |
| `BeforeOrEqual(&f.EndsOn)` | 等于或早于另一个字段的日期或时间，或等于或早于固定的 `date.Date` 或 `time.Time` |
| `DateEquals(&f.StartsOn)` | 与另一个字段的日期或时间相同，或与固定的 `date.Date` 或 `time.Time` 相同 |
| `AfterToday` | 今天之后的日期 |
| `TodayOrAfter` | 今天或之后的日期 |
| `BeforeToday` | 今天之前的日期 |
| `TodayOrBefore` | 今天或之前的日期 |

HTML 的 `<input type="date">` 会提交诸如 `2024-02-29` 的日期。请把字段声明为来自 `go.laravel.com/date` 的 [`date.Date`](/go/docs/time#calendar-dates)，Laravel 会像 `Date` 规则那样检查该值是否为真实日历日期。你的处理器随后会收到带类型的日期：

```go
package bookings

import (
	"go.laravel.com/date"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
)

type StoreBooking struct {
	StartsOn date.Date `json:"starts_on"`
	EndsOn   date.Date `json:"ends_on"`
}

func (f *StoreBooking) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.StartsOn, rule.Required, rule.TodayOrAfter),
		rule.Field(&f.EndsOn, rule.Required, rule.AfterOrEqual(&f.StartsOn)),
	)
}
```

在这个示例中，客人可以预订今天或之后开始、并在开始当天或之后结束的住宿。Laravel 用应用的时钟按 UTC 的今天日期进行比较，因此对于世界另一部分的用户来说，今天可能已经是明天。测试可以用测试客户端的 [`TravelTo`](/go/docs/testing#time-travel) 移动「今天」。

`Timezone` 接受 IANA 时区数据库中的名称，例如 `America/Chicago` 或 `UTC`。请把字段声明为 `string`，并在你希望按用户时区显示时间时把它传给 `time.LoadLocation`。例如，`date.TodayIn(r, loc)` 返回该时区的当前日期。想了解更多，请查看日期与时间指南中关于[时区](/go/docs/time#timezones)的小节。

<a name="date-times"></a>
#### 日期时间

`DateTime` 要求带秒和 UTC 偏移的 RFC 3339 时间戳，例如 `2024-02-29T09:30:00Z` 或 `2024-02-29T09:30:00-05:00`。`time.Time` 字段会像 `DateTime` 规则那样自行检查此格式，你的处理器会收到该值所描述的时刻。当 `After` 之类的规则比较两个时间戳时，它比较的是它们所描述的时刻，而不是书写的时钟时间。例如，`2024-02-29T09:30:00-05:00` 晚于 `2024-02-29T10:00:00Z`，因为纽约的 9:30 是 UTC 的 14:30：

```go
type StoreAppointment struct {
	StartsAt time.Time `json:"starts_at"`
	EndsAt   time.Time `json:"ends_at"`
}

func (f *StoreAppointment) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.StartsAt, rule.Required),
		rule.Field(&f.EndsAt, rule.Required, rule.After(&f.StartsAt)),
	)
}
```

> [!NOTE]
> HTML 的 `<input type="datetime-local">` 会提交不带偏移的时间，例如 `2024-02-29T09:30`，因此 `time.Time` 字段无法读取它。请把字段声明为 `string` 并使用 `rule.DateFormat("2006-01-02T15:04")`，然后在处理器中用 `time.ParseInLocation` 和你选择的时区解析它。

<a name="date-formats"></a>
#### 日期格式

`Date` 和 `DateTime` 规则只接受浏览器日期输入和大多数 API 发送的标准格式，例如 `2024-02-29`。有时日期会以其他格式到达，例如用户在纯文本输入中把生日输入为 `29/02/2024`。对于这些字段，请改用 `DateFormat`，并传入你期望的布局，写法与 [`time.Parse`](https://pkg.go.dev/time#pkg-constants) 相同，例如 `02/01/2006`。文本必须是完全符合该布局的真实日期，因此 `02/01/2006` 会同时拒绝 `29/02/2023` 和 `1/02/2024`。

由于文本不是标准格式，请把字段声明为 `string`，并在验证之后把它解析为日期：

```go
package profile

import (
	"time"

	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"
)

type UpdateProfile struct {
	Birthday string `json:"birthday"`
}

func (f *UpdateProfile) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Birthday, rule.Required, rule.DateFormat("02/01/2006")),
	)
}

func Update(r *web.Request) *web.Response {
	form, err := r.Validate[UpdateProfile]()
	if err != nil {
		return web.Fail(err)
	}

	birthday, err := time.Parse("02/01/2006", form.Birthday)
	if err != nil {
		return web.Fail(err)
	}

	// 存储生日...

	return web.Back()
}
```

日期比较规则（例如 `After` 和 `TodayOrAfter`）只理解标准格式。因此，要比较以其他格式到达的日期，请在处理器中解析它并在那里比较。

<a name="formats"></a>
### 格式

| 规则 | 值满足以下条件时通过 |
| --- | --- |
| `Email` | 邮箱地址 |
| `URL` | `http` 或 `https` URL |
| `URLSchemes("https", "wss")` | 使用其中一种协议的 URL |
| `UUID` | 带连字符形式的 UUID |
| `UUIDVersion(7)` | 版本 7 的 UUID |
| `ULID` | ULID |
| `IP` | IPv4 或 IPv6 地址 |
| `IPv4` | IPv4 地址 |
| `IPv6` | IPv6 地址 |
| `MACAddress` | MAC 地址 |
| `HexColor` | 诸如 `#1e90ff` 的颜色 |
| `JSON` | JSON 文本 |
| `Base64` | 带填充的 Base64 文本 |
| `Regex("^[A-Z]{3}$")` | 匹配该模式的文本 |
| `NotRegex("(?i)admin")` | 不匹配该模式的文本 |

例如，这个表单检查联系人的邮箱地址、可选的网站，以及必须使用 HTTPS 的回调 URL：

```go
type UpdateContact struct {
	Email    string `json:"email"`
	Website  string `json:"website"`
	Callback string `json:"callback"`
}

func (f *UpdateContact) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Email, rule.Required, rule.Email),
		rule.Field(&f.Website, rule.URL),
		rule.Field(&f.Callback, rule.URLSchemes("https")),
	)
}
```

对于 IP 地址，你可以把字段声明为 `netip.Addr`，而不使用 `IP` 规则。Laravel 会像该规则那样检查值的格式，并在格式错误时显示该规则的错误消息。你的处理器随后会收到解析后的地址。

<a name="regular-expressions"></a>
#### 正则表达式

模式使用 Go 的 [`regexp` 语法](https://pkg.go.dev/regexp/syntax)，不带 `/` 分隔符。模式会匹配文本中的任意位置，因此请用 `^` 和 `$` 锚定，以匹配整个值：

```go
rule.Field(&f.SKU, rule.Required, rule.Regex(`^[A-Z]{3}-[0-9]{4}$`))
```

Go 的 `regexp` 语法不支持环视（look-around）或反向引用。

<a name="presence-and-acceptance"></a>
### 存在性与接受

| 规则 | 字段满足以下条件时通过 |
| --- | --- |
| `Required` | 存在且不为空。`0` 和 `false` 通过 |
| `Filled` | 如果存在，则不为空 |
| `Present` | 存在，即使为空 |
| `Missing` | 不存在。即使是 `null` 也会失败 |
| `Prohibited` | 不存在或为空 |
| `Accepted` | `"yes"`、`"on"`、`"1"`、`1`、`true` 或 `"true"` |
| `Declined` | `"no"`、`"off"`、`"0"`、0、`false` 或 `"false"` |

空值是指 `null`、空白文本或空列表。与其他规则不同，这些规则会检查缺失或为空的字段。当其中一条失败时，Laravel 会跳过该字段后续的规则。唯一不这样做的是 `Prohibited`。如果用户本不该发送的字段同时格式也有问题，用户会看到两个错误。想进一步了解只在某个条件成立时才适用的规则，请查看[条件规则](#conditional-rules)。

对于用户必须勾选的复选框（例如接受服务条款），请使用 `Accepted`。浏览器根本不会提交未勾选的复选框，因此可选复选框不需要任何规则：当框未勾选时，它的 `bool` 字段为 `false`：

```go
package auth

import (
	"go.laravel.com/hash"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
)

type Register struct {
	Email      string `json:"email"`
	Password   string `json:"password"`
	Terms      bool   `json:"terms"`
	Newsletter bool   `json:"newsletter"`
}

func (f *Register) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Email, rule.Required, rule.Email),
		rule.Field(&f.Password, rule.Required, rule.Min(8), hash.Password, rule.Confirmed),
		rule.Field(&f.Terms, rule.Accepted),
	)
}
```

<a name="database-records"></a>
### 数据库记录

`model.Unique` 检查[模型](/go/docs/models)表中没有哪一行已经具有提交的值，例如已被占用的 slug 或邮箱地址。`model.Exists` 检查模型表的某一行具有提交的值，例如用户选择的分类 ID：

```go
type StorePost struct {
	Slug       string  `json:"slug"`
	CategoryID int64   `json:"category_id"`
	TagIDs     []int64 `json:"tag_ids"`
}

func (f *StorePost) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Slug, rule.Required, rule.Max(255), model.Unique[models.Post]()),
		rule.Field(&f.CategoryID, rule.Required, model.Exists[models.Category]()),
		rule.Field(&f.TagIDs, rule.Max(20), rule.Each(model.Exists[models.Tag]())),
	)
}
```

省略列名时，`model.Unique` 检查与所验证字段名匹配的列（`Slug` 对应 `slug`），`model.Exists` 检查模型的 `ID` 列（`id`）。如果表单字段和列名不同，请显式传入列名：

```go
rule.Field(&f.NewEmail, rule.Required, rule.Email, model.Unique[models.User]("email")),
rule.Field(&f.CategorySlug, rule.Required, model.Exists[models.Category]("slug")),
```

这两条规则都会用模型的结构体字段核对列名，因此拼错的列会立即 panic。

对于没有模型的表，请把表名和列名传给 `rule.Unique` 或 `rule.Exists`：

```go
rule.Field(&f.Slug, rule.Required, rule.Max(255), rule.Unique("posts", "slug")),
rule.Field(&f.CategoryID, rule.Required, rule.Exists("categories", "id")),
```

这两对规则都会查询请求的[数据库](/go/docs/database)，如果请求有事务，则在事务内查询。当它们失败时，用户会看到诸如 "The slug has already been taken." 和 "The selected category id is invalid." 的消息。

每条规则检查一个值。要检查列表中的每个 ID，请把 `model.Exists` 放进 `rule.Each`，就像这个示例中的 `TagIDs` 那样。这会为每个条目运行一次查询，因此请用 `rule.Max` 限制列表可以包含的条目数。

比较遵循列的排序规则（collation）。使用不区分大小写排序规则的 MySQL 列在行中为 `taylor@example.com` 时能匹配 `Taylor@example.com`，而 PostgreSQL 和 SQLite 会精确比较文本。对于希望在验证和存储之前规范化大小写的字段（例如邮箱地址），请添加 `transform:"lowercase"`，如[转换输入字段](#transforming-input-fields)所述。当你希望保留用户的原始大小写（例如用户名或显示名），同时仍在所有数据库中拒绝不区分大小写的重复项时，请在 `model.Unique` 或 `rule.Unique` 上调用 `IgnoreCase()`：

```go
rule.Field(&f.Username, rule.Required, model.Unique[models.User]().IgnoreCase())
```

<a name="ignoring-a-row"></a>
#### 忽略某一行

当用户更新个人资料时，他们当前的邮箱地址已经在 `users` 表中，因此普通的 `Unique` 规则会报告它已被占用。使用 `Ignore` 可以在检查中跳过给定的模型或 ID。在这个示例中，该路由运行在 [`auth.Authenticate` 中间件](/go/docs/authentication#protecting-routes)之后，因此 `Rules` 从请求中读取已登录用户并忽略他们的行：

```go
package profile

import (
	"go.laravel.com/model"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"

	"app/models"
)

type UpdateEmail struct {
	Email string `json:"email"`
}

func (f *UpdateEmail) Rules(r *web.Request) (validation.Rules, error) {
	user := r.User[models.User]()

	return validation.For(f,
		rule.Field(&f.Email,
			rule.Required,
			rule.Email,
			model.Unique[models.User]().Ignore(user),
		),
	), nil
}
```

`model.Unique` 的 `Ignore` 接受模型（值或指针）或其原始 ID，并跳过与模型 ID 列匹配的行。在 `rule.Unique` 上，`Ignore` 接受 ID 并跳过 `id` 列匹配的行。编辑另一条记录的页面也有同样的问题：在 `PUT /teams/{team}` 上，团队自身的行已经保存了它的当前名称，因此请改为传入该团队，就像 [`RenameTeam` 表单](#adding-rules-in-the-handler)那样。

<a name="filtering-rows"></a>
#### 过滤行

有时只有部分行应当计入，例如尚未归档的分类。`Where` 把 `Unique` 或 `Exists` 规则限定到列中保存指定值的行；当值为 `nil` 时，它检查列为 null 的行。例如，这条规则只接受未归档的分类：

```go
rule.Field(&f.CategoryID,
	rule.Required,
	model.Exists[models.Category]().Where("archived_at", nil),
)
```

对于 `Where` 无法表达的条件，`WhereGroup` 接受一个函数，把这些条件添加到[模型查询](/go/docs/models#filtering-models)（在 `rule.Unique` 和 `rule.Exists` 上是 `*db.Query`）。Laravel 会把条件放在括号中，因此 `OrWhere` 会留在括号内。例如，在接收请求的 `Rules` 方法中，这条规则接受公开的分类或用户拥有的分类：

```go
user := r.User[models.User]()

categories := model.Exists[models.Category]().WhereGroup(
	func(q *model.Builder[models.Category]) *model.Builder[models.Category] {
		return q.WhereEq("visibility", "public").OrWhereEq("owner_id", user.ID)
	},
)
```

当条件需要路由参数时，请从请求构建规则。在这里，邀请的邮箱必须在路由指定的团队内唯一，而不是在所有团队中唯一：

```go
package invitations

import (
	"go.laravel.com/model"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"

	"app/models"
)

type StoreInvitation struct {
	Email string `json:"email"`
}

func (f *StoreInvitation) Rules(r *web.Request) (validation.Rules, error) {
	team, err := r.PathInt("team")
	if err != nil {
		return validation.Rules{}, err
	}

	return validation.For(f,
		rule.Field(&f.Email,
			rule.Required,
			rule.Email,
			model.Unique[models.Member]().Where("team_id", team),
		),
	), nil
}

// POST /teams/{team}/invitations
func Store(r *web.Request) *web.Response {
	form, err := r.Validate[StoreInvitation]()
	if err != nil {
		return web.Fail(err)
	}

	// 向 form.Email 发送邀请...

	return web.Back()
}
```

<a name="passwords"></a>
### 密码

在接受新密码的表单上（例如注册或重置密码）使用 `rule.Password`：

```go
package auth

import (
	"go.laravel.com/hash"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
)

type Register struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

func (f *Register) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Email, rule.Required, rule.Email),
		rule.Field(&f.Password, rule.Required, rule.Password, hash.Password, rule.Confirmed),
	)
}
```

默认情况下，`rule.Password` 要求至少 8 个字符。要在一处配置应用的密码要求，请在 `bootstrap/app.go` 的 `laravel.Options` 上设置 `Password`：

```go
return laravel.Options{
	// ...
	Password: rule.Password.Min(8).Letters().MixedCase().Numbers(),
}
```

| 方法 | 要求 |
| --- | --- |
| `Min(8)` | 至少 8 个字符 |
| `Max(64)` | 至多 64 个字符 |
| `Letters()` | 至少一个字母 |
| `MixedCase()` | 至少一个大写字母和一个小写字母 |
| `Numbers()` | 至少一个数字 |
| `Symbols()` | 至少一个符号、标点字符或空格 |

如果某个表单需要与应用默认值不同的要求，例如管理员密码需要 12 个字符和一个符号，请把这些方法直接链式调用到该字段的 `rule.Password` 上：

```go
rule.Field(&f.Password, rule.Required, rule.Password.Min(12).Symbols(), hash.Password, rule.Confirmed)
```

如果密码有多项要求未满足，会为每项要求报告一条消息。调用 `Message` 可以把它们替换为一条消息。

<a name="current-password"></a>
### 当前密码

`auth.CurrentPassword` 检查字段是否与已登录用户的密码匹配。请在修改用户密码或邮箱地址的表单上使用它：

```go
package profile

import (
	"go.laravel.com/auth"
	"go.laravel.com/hash"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
)

type UpdatePassword struct {
	CurrentPassword string `json:"current_password"`
	Password        string `json:"password"`
}

func (f *UpdatePassword) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.CurrentPassword, rule.Required, auth.CurrentPassword),
		rule.Field(&f.Password, rule.Required, rule.Min(8), hash.Password, rule.Confirmed),
	)
}
```

密码错误和访客都会以 "The password is incorrect." 失败。它从会话或[请求守卫](/go/docs/authentication#stateless-authentication)中读取用户。

请为每个新密码添加 [`hash.Password`](/go/docs/hashing#password-length) 规则，就像这个表单那样。它让密码保持在 bcrypt 哈希的 72 字节之内。

<a name="files"></a>
### 文件

要验证[上传的文件](/go/docs/requests#files)，请把它声明为 `*web.Upload` 字段，并为该字段指定文件的规则。你的处理器随后会在验证后的结构体中收到文件，因此可以存储它。例如，假设你的 `User` 模型有一个 `avatar_path` 列：

```go
package profile

import (
	"go.laravel.com/db"
	"go.laravel.com/model"
	"go.laravel.com/storage"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"

	"app/models"
)

type UpdateProfile struct {
	Name   string      `json:"name"`
	Avatar *web.Upload `json:"avatar"`
	Resume *web.Upload `json:"resume"`
}

func (f *UpdateProfile) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Name, rule.Required, rule.Max(255)),
		rule.Field(&f.Avatar, rule.Required, rule.Image, rule.Max(2048)),
		rule.Field(&f.Resume, rule.Mimes("pdf"), rule.Max(10240)),
	)
}

func Update(r *web.Request) *web.Response {
	form, err := r.Validate[UpdateProfile]()
	if err != nil {
		return web.Fail(err)
	}

	path, err := form.Avatar.Store(r, storage.Use("public"), "avatars")
	if err != nil {
		return web.Fail(err)
	}

	user := r.User[models.User]()
	if err := model.Update(r, user, db.Values{"avatar_path": path}); err != nil {
		return web.Fail(err)
	}

	return web.Back()
}
```

当请求没有发送文件时，`*web.Upload` 字段为 `nil`，因此可选的 `Resume` 字段不需要额外规则。对于 `<input type="file" name="photos[]" multiple>`，请把字段声明为 `[]*web.Upload`。`rule.Each` 之外的规则统计文件数量，`rule.Each` 之内的规则检查每个文件，例如 `rule.Field(&f.Photos, rule.Max(5), rule.Each(rule.Image, rule.Max(5120)))`。

| 规则 | 字段满足以下条件时通过 |
| --- | --- |
| `File` | 上传的文件 |
| `Image` | JPEG、PNG、GIF、BMP 或 WebP 图像 |
| `Mimes("pdf", "video/*")` | 这些类型之一的文件，可按扩展名命名（例如 `pdf`），也可按 MIME 类型命名（例如 `video/*` 表示任意视频） |
| `Extensions("csv")` | 文件名具有其中一个扩展名的文件 |
| `Min(10)` | 至少 10 KB 的文件 |
| `Max(2048)` | 至多 2,048 KB 的文件 |

`Image` 和 `Mimes` 检查文件内容，而不是用户给它的名称或浏览器声明的类型，因此改了名的可执行文件无法通过 `Image`。SVG 无法通过 `Image`，因为 SVG 可以携带脚本。

`Extensions` 只查看文件名的结尾，例如 `.csv`，因此无法判断名为 `contacts.csv` 的文件是否真的是 CSV。当格式很重要时，请把 `Extensions` 与 `Mimes` 搭配使用。

默认情况下，请求最大可达 16 MiB，最多上传 20 个文件，Laravel 会在验证读取之前拒绝更大的表单。要允许路由接受更大的文件，请查看路由指南中关于[请求限制](/go/docs/routing#request-limits)的小节。

<a name="conditional-rules"></a>
## 条件规则

有些字段只在另一个字段具有某个值时才重要。当客户希望配送时，收货地址是必需的，而这时自提说明就毫无意义。由于 `Validate` 在调用 `Rules` 之前已经把请求绑定到结构体，你可以把任何 Go 条件传给 `rule.When`：

```go
type StoreShipment struct {
	Delivery    string `json:"delivery"`
	Address     string `json:"address"`
	PickupNotes string `json:"pickup_notes"`
}

func (f *StoreShipment) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Delivery, rule.Required, rule.In("ship", "pickup")),
		rule.Field(&f.Address, rule.When(f.Delivery == "ship", rule.Required)),
		rule.Field(&f.PickupNotes, rule.When(f.Delivery == "ship", rule.Prohibited)),
	)
}
```

`rule.When` 只在条件为 `true` 时应用它的规则，为 `false` 时跳过。你可以向 `rule.When` 传入多个规则，包括 `rule.Bail` 或 `rule.Each`，并为条件编写任意 Go 表达式。

由于 `r.Bind` 会把表单复选框（`"on"`、`"yes"`、`"1"`）和 JSON 布尔值解码到 `bool` 字段，你可以直接检查复选框字段，例如 `rule.When(f.Gift, rule.Required)`。要检查字段是否被发送，请把它声明为 [`validation.Sometimes`](#fields-a-request-may-leave-out) 并检查 `f.Email.Present`。要检查可选嵌套结构体指针中的字段，请先防范 `nil`：

```go
rule.Field(&f.Phone,
	rule.When(f.Billing != nil && f.Billing.Country == "US", rule.Required),
)
```

<a name="nested-objects"></a>
## 嵌套对象

有时请求会把相关字段嵌套在一个对象中，例如结账时的收货地址和账单地址。JSON 客户端把每个地址作为对象发送，例如 `{"shipping": {"city": "Chicago"}}`，而 HTML 表单用方括号命名地址的字段，例如 `<input name="shipping[city]">`。Laravel 会把两者读入同一个结构体。

要验证嵌套对象，请把它声明为独立的结构体，并给它添加自己的 `Rules` 方法。Laravel 会用这些规则检查已验证表单中的每个 `Address`，与表单自身的 `Rules` 方法一并运行：

```go
type Checkout struct {
	Email    string   `json:"email"`
	Shipping Address  `json:"shipping"`
	Billing  *Address `json:"billing"`
}

func (c *Checkout) Rules() validation.Rules {
	return validation.For(c,
		rule.Field(&c.Email, rule.Required, rule.Email),
	)
}

type Address struct {
	Street  string `json:"street"`
	City    string `json:"city"`
	Country string `json:"country"`
	State   string `json:"state"`
}

func (a *Address) Rules() validation.Rules {
	return validation.For(a,
		rule.Field(&a.Street, rule.Required, rule.Max(255)),
		rule.Field(&a.City, rule.Required),
		rule.Field(&a.Country, rule.Required, rule.Size(2)),
		rule.Field(&a.State, rule.When(a.Country == "US", rule.Required)),
	)
}
```

如果收货地址缺少城市，Laravel 会在 `shipping.city` 下报告错误，这样你的表单就能把它显示在正确的输入旁边。Laravel 会对每个已绑定的地址运行 `Address` 的 `Rules` 方法，因此 `a.Country == "US"` 检查的是该地址自己的国家。`Billing` 是指针，因此客户可以省略账单地址，例如按收货地址计费。当请求确实包含账单地址时，Laravel 会用相同的 `Address` 规则检查它。

<a name="validating-lists"></a>
## 验证列表

许多表单会发送列表，例如订单中的商品或文章上的标签。带有自己 `Rules` 方法的结构体切片（例如 `[]OrderItem`）会用这些规则验证每个条目。对于文本、数字或其他单一值的列表，请把每个条目的规则放进 `rule.Each`：

```go
type StoreOrder struct {
	Items []OrderItem `json:"items"`
	Tags  []string    `json:"tags"`
}

func (f *StoreOrder) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Items, rule.Required, rule.Max(50)),
		rule.Field(&f.Tags,
			rule.Max(10),
			rule.Each(rule.Required, rule.Max(50), rule.Distinct),
		),
	)
}

type OrderItem struct {
	ProductID int64   `json:"product_id"`
	Quantity  int     `json:"quantity"`
	Price     float64 `json:"price"`
	Cost      float64 `json:"cost"`
}

func (i *OrderItem) Rules() validation.Rules {
	return validation.For(i,
		rule.Field(&i.ProductID, rule.Required, model.Exists[models.Product]()),
		rule.Field(&i.Quantity, rule.Required, rule.Between(1, 99)),
		rule.Field(&i.Price, rule.GT(&i.Cost)),
	)
}
```

`rule.Each` 之外的规则应用于列表本身，因此 `rule.Max(10)` 限制它包含多少个标签，而 `rule.Required` 会拒绝空列表。Laravel 用「点」号表示法报告条目的错误，并带上条目在列表中的位置，例如第三个条目的数量是 `items.2.quantity`，第四个标签是 `tags.3`。表单用方括号提交列表，例如 `tags[]=go` 或 `items[0][quantity]=2`，JSON 客户端则发送数组。

`OrderItem` 规则中的 `GT(&i.Cost)` 会把每个条目的价格与该条目自己的成本进行比较。

| 规则 | 列表满足以下条件时通过 |
| --- | --- |
| `Min(1)` | 至少有 1 个条目 |
| `Max(10)` | 至多有 10 个条目 |
| `Distinct` | 没有重复的条目，在 `rule.Each` 内使用时 |
| `Contains("editor")` | 包含列出的每个值 |
| `DoesntContain("admin")` | 不包含列出的任何值 |
| `List` | 按顺序具有 `0`、`1`、`2` 等键 |
| `AllowedKeys("theme", "locale")` | 是键全部在这些之中的映射 |
| `RequiredKeys("theme")` | 是具有其中每个键的映射 |

例如，用户的偏好设置可能以设置映射的形式到达。你不希望存储应用不认识的键，而每个用户都需要一个主题。`AllowedKeys` 会拒绝你不想接受的键，`RequiredKeys` 要求某些键必须存在：

```go
type UpdatePreferences struct {
	Preferences map[string]string `json:"preferences"`
}

func (f *UpdatePreferences) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Preferences,
			rule.Required,
			rule.AllowedKeys("theme", "locale"),
			rule.RequiredKeys("theme"),
		),
	)
}
```

`{"preferences": {"theme": "dark"}}` 通过。`admin` 键会使 `AllowedKeys` 失败，而只发送 `locale` 会使 `RequiredKeys` 失败。要验证映射中的每个值，请像处理切片那样在映射字段上使用 `rule.Each`。

<a name="contains-and-distinct"></a>
### 包含与去重

`Contains`、`DoesntContain` 和 `Distinct` 精确比较条目。文本区分大小写，`1` 和 `"1"` 是不同的，因此 `rule.Contains("1")` 不会让 JSON 数字 `1` 通过。`Distinct` 会报告每个与其他条目重复的条目，因此 `["member", "owner", "member"]` 会在 `roles.0` 和 `roles.2` 下各得到一个错误：

```go
type UpdateRoles struct {
	Roles []string `json:"roles"`
}

func (f *UpdateRoles) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Roles,
			rule.Required,
			rule.Contains("member"),
			rule.DoesntContain("owner"),
			rule.Each(rule.Distinct),
		),
	)
}
```

<a name="custom-messages-and-labels"></a>
## 自定义消息与标签

每条内置规则都有一条英文消息，其中填入了字段名，例如 "The email field is required."。要在消息中显示不同的名称，例如用 "email address" 代替 "email"，请把 `Label` 链式调用到 `rule.Field` 上。要替换某条规则的消息，请把 `Message` 链式调用到该规则本身：

```go
type StoreUser struct {
	Email string `json:"email"`
}

func (f *StoreUser) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Email,
			rule.Required.Message("Please enter your :attribute."),
			rule.Email,
		).Label("email address"),
	)
}
```

缺失邮箱现在显示 "Please enter your email address."，无效邮箱显示 "The email address field must be a valid email address."。标签只改变消息，不改变字段在 `errors` 中的键。

当规则的消息提到另一个字段时，也会使用该字段的标签。例如，如果 `StartsOn` 有 `Label("arrival date")`，`EndsOn` 有 `Label("departure date")`，那么 `EndsOn` 上的 `After(&f.StartsOn)` 规则会以 "The departure date field must be a date after arrival date." 失败。

对于用 `rule.Each` 验证的列表，请把 `Label` 链式调用到 `rule.Each` 上，把 `Message` 链式调用到每个条目的规则上：

```go
type StoreArticle struct {
	Tags []string `json:"tags"`
}

func (f *StoreArticle) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Tags,
			rule.Max(10).Message("Choose at most :max tags."),
			rule.Each(
				rule.Required.Message("Tag #:position can't be blank."),
				rule.Distinct.Message("Tag #:position is listed twice."),
			).Label("tag"),
		),
	)
}
```

消息可以使用以下占位符：

| 占位符 | 值 |
| --- | --- |
| `:attribute` | 字段的标签 |
| `:Attribute`、`:ATTRIBUTE` | 首字母大写的标签，或全大写的标签 |
| `:min`、`:max`、`:size`、`:value`、`:digits`、`:decimal` | 规则的限值 |
| `:other`、`:date` | 规则所比较字段的标签 |
| `:values` | 规则所比较的值 |
| `:format` | `DateFormat` 的布局 |
| `:unexpected` | `AllowedKeys` 拒绝的键 |
| `:index`、`:position` | 列表条目的索引（从 0 开始）或位置（从 1 开始） |

字段的类型也会检查它的值，即使没有规则。例如，`int` 字段会拒绝 `"two"`，`date.Date` 字段会拒绝不是有效日期的文本。要替换这项检查的消息，请把 `Invalid` 链式调用到 `rule.Field` 上（对于列表条目则是 `rule.Each`）：

```go
type StoreTickets struct {
	Quantity int `json:"quantity"`
}

func (f *StoreTickets) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Quantity).Invalid("Enter a whole number of tickets."),
	)
}
```

`Invalid` 只替换值不符合字段类型时的消息。你为字段指定的规则（例如 `Required` 或 `Max`）失败时仍保留它们自己的消息。

<a name="custom-rules"></a>
## 自定义规则

当内置规则无法覆盖某项检查时，请编写自己的规则。规则是任何具有 `Validate(ctx context.Context, field validation.Field) error` 方法的类型。返回 `nil` 表示接受该值，或者用 `field.Fail` 加一条消息来拒绝它。然后像使用内置规则那样把规则添加到表单的规则中。你不需要在任何地方注册它：

```go
package rules

import (
	"context"
	"strings"

	"go.laravel.com/validation"
)

type Slug struct{}

func (Slug) Validate(ctx context.Context, field validation.Field) error {
	slug := field.String()
	if slug == "" || strings.Trim(slug, "abcdefghijklmnopqrstuvwxyz0123456789-") != "" {
		return field.Fail("The :attribute field must be a slug.")
	}

	return nil
}
```

```go
rule.Field(&f.Slug, rule.Required, rule.Max(100), rules.Slug{})
```

对于只有一个表单需要的检查，你也可以直接内联编写。`rule.Func` 可以把函数转换为规则：

```go
rule.Field(&f.Username, rule.Func(func(ctx context.Context, field validation.Field) error {
	if field.String() == "admin" {
		return field.Fail("The :attribute is reserved.")
	}

	return nil
}))
```

`validation.Field` 为规则提供检查所需的内容：

- `Value` 是结构体上绑定的 Go 值，上传文件则是 `validation.File`，当字段缺失或为 `null` 时为 `nil`。当你编写处理多种字段类型的规则时，也可以用 `String`、`Number` 或 `File` 读取它。
- `Path` 是字段的路径，例如 `items.7.slug`。
- `Other("country")` 返回同一结构体中的另一个字段。在[嵌套结构体的规则](#nested-objects)中，`Other("country")` 读取同一地址的国家。使用「点」号表示法深入嵌套对象，例如 `Other("shipping.country")`。
- `Input()` 返回整个请求的输入，用于读取当前结构体之外的字段，例如从订单条目的规则内部读取顶层的 `currency`。

`Fail` 的消息可以使用 `:attribute` 表示字段的标签，使用 `:index` 和 `:position` 表示列表中的条目。要替换自定义规则在特定字段上的消息，请用 `rule.Message(rules.Slug{}, "Choose a valid :attribute.")` 包装该规则。要添加自己的占位符，请返回一个 `*validation.Failure`，由它的 `Replace` 填充这些占位符：

```go
return &validation.Failure{
	Rule:    "slug",
	Message: "The :attribute may only hold :allowed.",
	Replace: map[string]string{"allowed": "lowercase letters, numbers, and dashes"},
}
```

与内置规则一样，自定义规则会跳过缺失、空白或为 `null` 的字段。要同时检查这些值，请为规则添加一个返回 `true` 的 `Implicit() bool` 方法。

<a name="querying-the-database"></a>
### 查询数据库

规则会收到请求的上下文，因此它可以查询数据库或调用其他服务。例如，这条规则允许存在且未过期的优惠码通过：

```go
package rules

import (
	"context"

	"go.laravel.com/date"
	"go.laravel.com/db"
	"go.laravel.com/validation"
)

type ValidCoupon struct{}

func (ValidCoupon) Validate(ctx context.Context, field validation.Field) error {
	exists, err := db.Table("coupons").
		WhereEq("code", field.String()).
		WhereGt("expires_at", date.Now(ctx)).
		Exists(ctx)
	if err != nil {
		return err
	}

	if !exists {
		return field.Fail("The :attribute isn't a valid coupon.")
	}

	return nil
}
```

`db.Table` 查询请求的数据库，如果请求有事务则在事务内查询。请把开销小的规则放在前面并添加 `rule.Bail`，这样已经无效的输入永远不会到达查询。对于 `field.Fail` 之外的任何错误（例如查询失败），请原样返回。它会停止验证并到达你的错误处理器，而不是显示为字段错误。

<a name="validating-data-without-a-request"></a>
## 在没有请求的情况下验证数据

要验证并非来自 HTTP 请求的数据，例如控制台命令导入的 CSV 文件的每一行，请填充结构体并把它的指针传给 `validation.Validate`。它会直接读取结构体的字段并运行其 `Rules` 方法，就像 `r.Validate` 对表单所做的那样。`Unique` 和 `Exists` 会查询 `ctx` 携带的数据库：

```go
package imports

import (
	"context"

	"go.laravel.com/model"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"

	"app/models"
)

type ImportedUser struct {
	Name  string `json:"name"`
	Email string `json:"email"`
}

func (f *ImportedUser) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Name, rule.Required, rule.Max(255)),
		rule.Field(&f.Email, rule.Required, rule.Email, model.Unique[models.User]()),
	)
}

func checkRow(ctx context.Context, row []string) (ImportedUser, validation.Errors, error) {
	user := ImportedUser{
		Name:  row[0],
		Email: row[1],
	}

	failed, err := validation.Validate(ctx, &user)

	return user, failed, err
}
```

如果结构体没有定义 `Rules` 方法，或者你希望改用一次性规则检查它，请把 `rule.Field` 参数直接传给 `validation.Validate`：

```go
failed, err := validation.Validate(ctx, &user,
	rule.Field(&user.Name, rule.Required, rule.Max(255)),
	rule.Field(&user.Email, rule.Required, rule.Email, model.Unique[models.User]()),
)
```

`Validate` 返回失败的字段，顺序与结构体声明它们的顺序一致；当行通过时返回空列表。非 nil 的 `err` 意味着某条规则无法完成（例如数据库查询失败），而不是数据无效。没有请求数据时，零值（例如空字符串、`nil` 指针或切片，或者零值 `time.Time`）对 `rule.Required` 而言视为缺失。

要在命令或后台任务中检查失败项，可以遍历 `failed.All` 按顺序访问每个字段及其消息，或者调用 `failed.Messages` 读取单个字段的消息：

```go
if err != nil {
	return err
}

for field, messages := range failed.All() {
	for _, message := range messages {
		fmt.Printf("%s: %s\n", field, message)
	}
}

emailErrors := failed.Messages("email")
```

如果你在 HTTP 处理器中调用 `validation.Validate`，请把 `r` 作为上下文传入，并用 `web.InvalidErrors` 返回任何失败项。Laravel 会带着错误把浏览器重定向回表单，或者对 API 客户端返回列出这些错误的 `422` JSON 响应：

```go
func Import(r *web.Request) *web.Response {
	user := ImportedUser{
		Name:  "Taylor",
		Email: "not-an-email",
	}

	failed, err := validation.Validate(r, &user)
	if err != nil {
		return web.Fail(err)
	}

	if len(failed) > 0 {
		return web.InvalidErrors(failed)
	}

	// 存储用户...

	return web.RedirectRoute("users.index")
}
```

<a name="testing"></a>
## 测试

测试客户端的响应提供了针对验证错误的断言。它们会从 JSON 响应中或重定向后的会话中读取错误：

```go
package feature_test

import (
	"testing"

	"app/tests"
)

func TestAPostNeedsATitle(t *testing.T) {
	client := tests.New(t)

	client.PostJSON("/posts", map[string]any{"title": "", "body": "Hello, world."}).
		AssertStatus(422).
		AssertInvalid("title").
		AssertInvalidMessage("title", "is required").
		AssertValid("body")
}
```

`AssertInvalidMessage` 检查字段的某条消息是否包含该文本。不带字段的 `AssertValid()` 检查完全没有错误。对于包含[多个表单](#pages-with-several-forms)的页面，请用 `AssertInvalidIn("login", "email")`、`AssertInvalidMessageIn` 和 `AssertValidIn` 检查命名错误包的错误。

验证失败的浏览器表单会回到它来源的页面。因此要测试表单，请用 `From` 从该页面发送请求，然后检查重定向、错误以及 Laravel 闪存到会话的输入：

```go
import "net/url"

client.From("/posts/create").
	Post("/posts", url.Values{"title": {""}, "body": {"Hello, world."}}).
	AssertRedirectBackWithErrors("title").
	AssertSessionHasInput("body", "Hello, world.")
```

想了解更多，请查看测试指南中关于[重定向回原页面](/go/docs/testing#redirecting-back)的小节。
