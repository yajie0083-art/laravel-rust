# 授权

- [简介](#introduction)
- [编写策略](#writing-policies)
    - [策略响应](#denying-with-a-message)
    - [不涉及记录的能力](#abilities-without-a-record)
    - [访客](#guests)
    - [让管理员拥有全部权限](#allowing-administrators-everything)
    - [需要查询数据库的能力](#abilities-that-query-the-database)
- [检查能力](#checking-abilities)
    - [传入更多参数](#passing-more-arguments)
    - [为表单授权](#authorizing-a-form)
    - [检查用户之外的类型](#checking-types-other-than-users)
- [向前端共享能力](#sharing-abilities-with-the-frontend)
    - [在视图中](#sharing-abilities-in-views)
    - [配合 Inertia](#sharing-abilities-with-inertia)
- [测试](#testing)

<a name="introduction"></a>
## 简介

[认证](/go/docs/authentication)识别当前用户是谁，而授权则决定允许他们执行哪些操作。例如，在一个博客应用中，任何用户都可以阅读已发布的文章，但只有文章作者才能编辑或删除它。

Laravel 把授权规则组织为策略。一个策略是一组函数，每个能力（例如更新或删除文章）对应一个函数，每个函数返回一个为给定用户做出决定的 `auth.Ability`。由于检查能力时调用的是策略函数本身，拼错名称或记录类型错误都会在应用编译时被发现：

```go
if err := auth.Authorize(r, policies.UpdatePost(&post)); err != nil {
	return web.Fail(err)
}
```

<a name="writing-policies"></a>
## 编写策略

把策略放在 `policies` 包中，并为每个模型提供一个单独的文件。每个函数接收决策所需的记录，并返回一个 `auth.Ability`。该能力是一个函数，它接收已登录用户，允许操作时返回 `nil`，拒绝时返回一个拒绝响应。

例如，假设每个 `Post` 模型都保存作者的 `UserID`。下面位于 `policies/post.go` 的策略只允许作者更新或删除文章：

```go
package policies

import (
	"go.laravel.com/auth"

	"app/models"
)

func UpdatePost(post *models.Post) auth.Ability[models.User] {
	return func(user *models.User) error {
		return auth.Allow(user.ID == post.UserID)
	}
}

func DeletePost(post *models.Post) auth.Ability[models.User] {
	return func(user *models.User) error {
		return auth.Allow(user.ID == post.UserID)
	}
}
```

当参数为真时，`auth.Allow` 返回 `nil`，否则返回一个拒绝。这里没有需要注册的东西：你在检查能力的任何地方导入 `policies` 包即可。

请按能力所允许的操作及其对应的模型命名每个函数。常用的名称有 `ViewAnyPost`、`ViewPost`、`CreatePost`、`UpdatePost`、`DeletePost`、`RestorePost` 和 `ForceDeletePost`，你也可以添加应用需要的任何能力。

由于策略是一组普通函数，执行相同检查的能力可以在同一个文件中共享一个未导出的辅助函数：

```go
func UpdatePost(post *models.Post) auth.Ability[models.User] {
	return func(user *models.User) error {
		return auth.Allow(ownsPost(user, post))
	}
}

func DeletePost(post *models.Post) auth.Ability[models.User] {
	return func(user *models.User) error {
		return auth.Allow(ownsPost(user, post))
	}
}

func ownsPost(user *models.User, post *models.Post) bool {
	return user.ID == post.UserID
}
```

<a name="denying-with-a-message"></a>
### 策略响应

当 `auth.Allow` 拒绝某个操作时，用户会收到 `403` 状态和默认消息 "This action is unauthorized."。要改为返回自定义的拒绝消息，请返回带消息的 `auth.Deny`，或者返回 `nil` 以允许该操作：

```go
func UpdatePost(post *models.Post) auth.Ability[models.User] {
	return func(user *models.User) error {
		if user.ID != post.UserID {
			return auth.Deny("You do not own this post.")
		}

		return nil
	}
}
```

当你希望对未授权用户隐藏某条记录是否存在时（例如另一个团队的私有项目），请返回 `auth.DenyAsNotFound()`，它会以 `404` 状态而不是 `403` 响应：

```go
func ViewProject(project *models.Project) auth.Ability[models.User] {
	return func(user *models.User) error {
		if user.TeamID != project.TeamID {
			return auth.DenyAsNotFound()
		}

		return nil
	}
}
```

如果你需要完全不同的 HTTP 状态码，请调用 `auth.DenyWithStatus`，它会以该状态码及其标准文本响应，例如 `401` 对应 "Unauthorized"：

```go
return auth.DenyWithStatus(401)
```

<a name="abilities-without-a-record"></a>
### 不涉及记录的能力

有些能力还不涉及具体记录，例如创建文章。它们的函数不接收参数。下面这个能力允许用户在验证邮箱地址之后创建文章：

```go
func CreatePost() auth.Ability[models.User] {
	return func(user *models.User) error {
		return auth.Allow(user.EmailVerifiedAt != nil)
	}
}
```

不涉及特定模型的能力（例如查看管理后台仪表盘）应放在单独的文件中，例如 `policies/admin.go`。例如，假设你的用户有一个 `IsAdmin` 字段：

```go
package policies

import (
	"go.laravel.com/auth"

	"app/models"
)

func ViewAdminDashboard() auth.Ability[models.User] {
	return func(user *models.User) error {
		return auth.Allow(user.IsAdmin)
	}
}
```

<a name="guests"></a>
### 访客

默认情况下，Laravel 会在不运行 `auth.Ability` 的情况下拒绝访客，因此能力总是会收到一个用户。要自行决定访客的权限，请改为返回 `auth.GuestAbility`，它对于未登录的访客会收到 `nil`。例如，假设文章有一个 `Published` 字段，任何人都可以查看已发布的文章，而只有作者可以查看草稿：

```go
func ViewPost(post *models.Post) auth.GuestAbility[models.User] {
	return func(user *models.User) error {
		return auth.Allow(post.Published || user != nil && user.ID == post.UserID)
	}
}
```

<a name="allowing-administrators-everything"></a>
### 让管理员拥有全部权限

有时你可能有一些管理员，他们被允许执行策略覆盖的每个操作。与其在每个能力中检查 `IsAdmin`，不如在同一个文件中写一个用该检查包装能力的函数，并包装管理员始终可以执行的每个能力：

```go
func orAdmin(ability auth.Ability[models.User]) auth.Ability[models.User] {
	return func(user *models.User) error {
		if user.IsAdmin {
			return nil
		}

		return ability(user)
	}
}

func UpdatePost(post *models.Post) auth.Ability[models.User] {
	return orAdmin(func(user *models.User) error {
		return auth.Allow(user.ID == post.UserID)
	})
}
```

包装函数在它所包装的能力之前运行，并按以下三种方式之一做出决定：

- 立即返回 `nil` 会授予权限，而不运行所包装的能力。
- 返回拒绝（例如对被停用的用户返回 `auth.Deny("Your account is suspended.")`）会立即拒绝权限。
- 调用所包装的能力则让它自行决定。

由于 Laravel 会在 `auth.Ability` 运行之前拒绝访客，`orAdmin` 永远不会收到 `nil` 用户。`auth.GuestAbility` 需要自己的包装函数，先检查 `nil`。

如果管理员可以执行所有操作，只有少数操作除外（例如永久删除文章），请在这些能力上不要使用 `orAdmin`：

```go
func ForceDeletePost(post *models.Post) auth.Ability[models.User] {
	return func(user *models.User) error {
		return auth.Allow(user.ID == post.UserID)
	}
}
```

<a name="abilities-that-query-the-database"></a>
### 需要查询数据库的能力

当授权检查需要查询数据库时，请把 `context.Context` 作为策略函数的第一个参数，并用它运行查询。例如，下面这个策略只允许作者在没有评论时删除文章：

```go
package policies

import (
	"context"

	"go.laravel.com/auth"
	"go.laravel.com/model"

	"app/models"
)

func DeletePost(ctx context.Context, post *models.Post) auth.Ability[models.User] {
	return func(user *models.User) error {
		if user.ID != post.UserID {
			return auth.Deny("You do not own this post.")
		}

		commented, err := model.Query[models.Comment]().Where("post_id", "=", post.ID).Exists(ctx)
		if err != nil {
			return err
		}

		if commented {
			return auth.Deny("You can't delete a post with comments.")
		}

		return nil
	}
}
```

处理器会把 `r` 作为上下文传入，例如 `policies.DeletePost(r, &post)`。如果能力返回的错误不是拒绝（例如数据库查询失败），Laravel 会让请求以 `500` 服务器错误失败，而不会把它当作授权拒绝。

<a name="checking-abilities"></a>
## 检查能力

策略写好后，在处理器的 `auth.Authorize` 或 `auth.Can` 中检查它的能力，传入请求以及策略函数返回的能力。

在这个例子中，处理器用 [`model.FromRoute`](/go/docs/models#finding-a-model-from-a-route) 查找文章。只有有权更新文章的用户才能看到它的编辑页面，而文章页面会告诉前端是否显示**删除**按钮：

```go
package posts

import (
	"go.laravel.com/auth"
	"go.laravel.com/inertia"
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
	"app/policies"
)

func Edit(r *web.Request) *web.Response {
	post, err := model.FromRoute[models.Post](r, "post")
	if err != nil {
		return web.Fail(err)
	}

	if err := auth.Authorize(r, policies.UpdatePost(&post)); err != nil {
		return web.Fail(err)
	}

	return inertia.Render("Posts/Edit", inertia.Props{"post": post})
}

func Show(r *web.Request) *web.Response {
	post, err := model.FromRoute[models.Post](r, "post")
	if err != nil {
		return web.Fail(err)
	}

	canDelete, err := auth.Can(r, policies.DeletePost(&post))
	if err != nil {
		return web.Fail(err)
	}

	return inertia.Render("Posts/Show", inertia.Props{"post": post, "canDelete": canDelete})
}
```

用户有权操作时 `auth.Authorize` 返回 `nil`，否则返回拒绝，因此把它的错误传给 `web.Fail` 会以[拒绝的状态码和消息](#denying-with-a-message)响应。`auth.Can` 返回 `bool`，让你可以自行分支，并且只在失败时（例如查询失败）返回错误，从不因拒绝而返回错误。

对于不接收记录的能力，例如 `CreatePost`，请不带参数调用策略函数：

```go
func Create(r *web.Request) *web.Response {
	if err := auth.Authorize(r, policies.CreatePost()); err != nil {
		return web.Fail(err)
	}

	return inertia.Render("Posts/Create")
}
```

两个函数都会像 [`auth.User`](/go/docs/authentication#retrieving-the-logged-in-user) 一样从上下文读取用户，因此它们在访客也可访问的路由上行为一致。访客会从 `auth.Authorize` 收到 `403`，从 `auth.Can` 收到 `false`，除非该能力是 [`GuestAbility`](#guests)。处理器调用的函数也可以用它收到的 `ctx` 检查能力，例如 `auth.Authorize(ctx, policies.UpdatePost(&post))`。

<a name="passing-more-arguments"></a>
### 传入更多参数

策略函数可以接收决策所需的任意数量的记录。例如，假设只有当某个分类未锁定时，作者才能把文章移动到该 `Category`：

```go
func MovePost(post *models.Post, category *models.Category) auth.Ability[models.User] {
	return func(user *models.User) error {
		return auth.Allow(user.ID == post.UserID && !category.Locked)
	}
}
```

检查能力时，请按函数的参数顺序传入这些记录：

```go
if err := auth.Authorize(r, policies.MovePost(&post, &category)); err != nil {
	return web.Fail(err)
}
```

<a name="authorizing-a-form"></a>
### 为表单授权

[表单类型](/go/docs/validation#authorizing-the-request)可以为传入的请求自行授权，因此验证该表单的每个处理器都会检查同一个能力，无需调用 `auth.Authorize`。请为表单类型添加一个 `Authorize` 方法。当能力需要模型时，例如 `/posts/{post}` 路由上的文章，请从路由查找该模型并返回 `auth.Authorize` 的结果：

```go
package posts

import (
	"go.laravel.com/auth"
	"go.laravel.com/model"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"

	"app/models"
	"app/policies"
)

type UpdatePost struct {
	Title string `json:"title"`
}

func (UpdatePost) Authorize(r *web.Request) error {
	post, err := model.FromRoute[models.Post](r, "post")
	if err != nil {
		return err
	}

	return auth.Authorize(r, policies.UpdatePost(&post))
}

func (f *UpdatePost) Rules() validation.Rules {
	return validation.For(f, rule.Field(&f.Title, rule.Required, rule.Max(255)))
}

func Update(r *web.Request) *web.Response {
	form, err := r.Validate[UpdatePost]()
	if err != nil {
		return web.Fail(err)
	}

	// Only users who may update the post get here, with a valid form.Title...

	return web.Redirect("/posts/" + r.PathValue("post"))
}
```

`r.Validate` 会在验证输入之前为当前用户调用 `Authorize`。无权更新文章的用户会收到拒绝响应，而不是验证错误。

<a name="checking-types-other-than-users"></a>
### 检查用户之外的类型

能力也可以为用户之外的类型做决定，例如一个团队，其订阅方案限制了可以拥有的项目数量。请用该类型代替用户来编写能力：

```go
func CreateProject() auth.Ability[models.Team] {
	return func(team *models.Team) error {
		return auth.Allow(team.ProjectsCount < team.ProjectLimit)
	}
}
```

`auth.Authorize` 和 `auth.Can` 只检查已登录用户，因此要检查团队，请直接用团队调用该能力。能力会返回它的拒绝，从而以 `403` 及其消息响应，例如在 `/teams/{team}/projects` 路由的处理器中：

```go
func Store(r *web.Request) *web.Response {
	team, err := model.FromRoute[models.Team](r, "team")
	if err != nil {
		return web.Fail(err)
	}

	if err := policies.CreateProject()(&team); err != nil {
		return web.Fail(err)
	}

	// ...
}
```

你也可以调用 `auth.AuthorizeFor(&team, policies.CreateProject())` 得到相同的拒绝错误（把 `nil` 主题视为访客），或者调用 `auth.Allows(&team, policies.CreateProject())` 得到 `bool`。两者也可以检查已登录用户之外的用户，例如团队的每个成员。

处理器之外的代码通过用收到的用户调用能力来检查权限，如上面的处理器用团队调用它。这样该检查在任务或命令中也能像在处理器中一样工作：

```go
func Publish(ctx context.Context, author *models.User, post *models.Post) error {
	if err := policies.UpdatePost(post)(author); err != nil {
		return err
	}

	return model.Update(ctx, post, db.Values{"published_at": date.Now(ctx)})
}
```

<a name="sharing-abilities-with-the-frontend"></a>
## 向前端共享能力

你的页面通常需要知道用户能做什么，以便对无权编辑的人隐藏**编辑**按钮。请在服务器端检查能力，并把结果传给你的视图或 Inertia 页面。

<a name="sharing-abilities-in-views"></a>
### 在视图中

在服务端渲染的[视图](/go/docs/views)中，在按钮处把能力传给 `can` 函数。`cannot` 则执行相反的操作。视图只能调用你给它的函数，因此请把策略函数加入 `bootstrap/app.go` 的 `ViewFuncs`，如模板指南中关于[用户与能力](/go/docs/templates#users-and-abilities)的部分所示。然后在模板中根据能力分支：

```html
{{if can (updatePost .Post)}}
    <a href="{{route "posts.edit" "post" .Post.ID}}">Edit</a>
{{end}}
```

<a name="sharing-abilities-with-inertia"></a>
### 配合 Inertia

使用 [Inertia](/go/docs/inertia) 时，在处理器中检查能力并把结果作为 props 传入：

```go
func Show(r *web.Request) *web.Response {
	post, err := model.FromRoute[models.Post](r, "post")
	if err != nil {
		return web.Fail(err)
	}

	canUpdate, err := auth.Can(r, policies.UpdatePost(&post))
	if err != nil {
		return web.Fail(err)
	}

	canDelete, err := auth.Can(r, policies.DeletePost(&post))
	if err != nil {
		return web.Fail(err)
	}

	return inertia.Render("Posts/Show", inertia.Props{
		"post": post,
		"can":  map[string]bool{"update": canUpdate, "delete": canDelete},
	})
}
```

对于每个页面都需要的能力，例如用户是否可以创建文章，请在 `bootstrap/app.go` 中从 Inertia 中间件的 [`share`](/go/docs/inertia#shared-data) 函数返回它们。带点的键会添加到共享的 `auth` prop 中，紧挨着 `auth.user`：

```go
func share(r *web.Request) (inertia.Props, error) {
	canCreatePosts, err := auth.Can(r, policies.CreatePost())
	if err != nil {
		return nil, err
	}

	return inertia.Props{
		"name":                         config.From(r).App.Name,
		"auth.user":                    models.CurrentUser(r),
		"auth.permissions.post.create": canCreatePosts,
	}, nil
}
```

隐藏按钮并不能保护端点，因此该操作的处理器仍然必须调用 `auth.Authorize`。

<a name="testing"></a>
## 测试

要测试处理器的授权，请用 [`ActingAs`](/go/docs/authentication#testing) 以不同用户身份发送请求，并检查每个响应。这个测试期望[策略响应](#denying-with-a-message)中的 `UpdatePost` 能力：

```go
package feature_test

import (
	"strconv"
	"testing"

	"go.laravel.com/model"

	"app/database/factories"
	"app/models"
	"app/tests"
)

func TestOnlyTheAuthorMayUpdateAPost(t *testing.T) {
	client := tests.New(t)
	author := client.Create(factories.User)
	other := client.Create(factories.User)

	post := models.Post{UserID: author.ID, Title: "Hello", Published: true}
	if err := model.Create(client.Context(), &post); err != nil {
		t.Fatal(err)
	}

	path := "/posts/" + strconv.FormatInt(post.ID, 10)

	client.ActingAs(&other).PutJSON(path, map[string]string{"title": "Goodbye"}).
		AssertForbidden().
		AssertJSONPath("message", "You do not own this post.")

	client.ActingAs(&author).PutJSON(path, map[string]string{"title": "Goodbye"}).
		AssertRedirect(path)
}
```

能力是普通函数，因此单元测试也可以用测试中构建的记录直接调用它，例如 `policies.UpdatePost(&post)(&user)`。`orAdmin` 之类的包装函数在直接调用时也会运行。
