# 加密

- [简介](#introduction)
- [配置](#configuration)
    - [轮换加密密钥](#rotating-your-encryption-key)
- [使用加密器](#using-the-encrypter)
    - [加密一个值](#encrypting-a-value)
    - [解密一个值](#decrypting-a-value)
    - [加密其他类型](#encrypting-other-types)
- [加密模型列](#encrypting-model-columns)
    - [列表与结构体](#encrypted-lists-and-structs)
    - [查询加密列](#querying-encrypted-columns)
    - [用新密钥重新加密列](#re-encrypting-columns)

<a name="introduction"></a>
## 简介

有时你需要存储一个稍后再读回来的秘密，例如用户用于访问另一个服务的 API 令牌。[哈希](/go/docs/hashing)做不到这一点，因为你无法从哈希中取回原值。`crypt` 包使用 AES-256 加密值，并为每个值附上消息认证码（MAC）签名，因此被他人修改过的值将无法解密。

Laravel 也会用加密器处理你的 [Cookie](/go/docs/cookies#cookies-and-encryption)，包括会话 Cookie，因此即使你从未亲自调用该包，应用也依赖它。

<a name="configuration"></a>
## 配置

加密器使用 `.env` 文件中 `APP_KEY` 变量里的密钥。Laravel CLI 会在你[创建应用](/go/docs/installation#creating-your-application)时设置它。如果你还没有 `.env` 文件（例如把应用克隆到另一台机器之后），请运行 `key:generate` 命令。它会从 `.env.example` 创建 `.env`，并写入一个安全的随机密钥：

```shell
laravel key:generate
```

请对密钥保密。任何拿到它的人都能读取你的加密值、伪造你的 Cookie，并创建你的应用会信任的[签名 URL](/go/docs/urls#signed-urls)。

默认情况下，Laravel 使用 `AES-256-CBC` 加密。你可以通过 `APP_CIPHER` 选择 `AES-128-CBC`、`AES-128-GCM` 或 `AES-256-GCM`。请在生成 `APP_KEY` 之前配置好加密算法，因为 AES-128 算法需要更短的密钥。之后再更改算法会使所有已加密的内容都无法读取，即使 `APP_PREVIOUS_KEYS` 中列出了旧密钥也一样。

<a name="rotating-your-encryption-key"></a>
### 轮换加密密钥

如果你更改应用的密钥，所有加密 Cookie（包括会话 Cookie）都将变得无法读取，于是所有用户都会被退出登录。你用旧密钥加密的其他内容也无法解密。

为避免这种情况，请把旧密钥列在 `APP_PREVIOUS_KEYS` 中，用逗号分隔，并保持与它们在 `APP_KEY` 中设置时完全一致：

```ini
APP_KEY=base64:J63qRTDLub5NuZvP+kb8YIorGS6qFYHKVo6u7179stY=
APP_PREVIOUS_KEYS=base64:2nLsGFGzyoae2ax3EF2Lyq/hH6QghBGLIq5uL+Gp8/w=
```

Laravel 始终使用当前密钥加密。解密时，它会先尝试当前密钥，再逐个尝试之前的密钥，因此用户能保持登录状态，你已经发送的签名 URL 和密码重置链接也能继续使用。

要轮换密钥，请把当前的 `APP_KEY` 复制到 `APP_PREVIOUS_KEYS`，然后生成新密钥。`key:generate` 会拒绝替换已设置的密钥，因此请传入 `--force`：

```shell
laravel key:generate --force
```

数据库中的值在再次写入之前仍会用旧密钥加密，因此在把这些行迁移到新密钥之前，请把旧密钥保留在 `APP_PREVIOUS_KEYS` 中。要了解具体做法，请查看[用新密钥重新加密列](#re-encrypting-columns)。

<a name="using-the-encrypter"></a>
## 使用加密器

`crypt` 包提供了自行加密和解密字符串及其他值的函数。每个函数都会从你传入的上下文中找到密钥，因此处理器传入 `r`，任务或命令传入它收到的 `ctx`。如果你希望 Laravel 为你加密和解密模型字段，请查看[加密模型列](#encrypting-model-columns)。

<a name="encrypting-a-value"></a>
### 加密一个值

你可以用 `crypt.EncryptString` 加密字符串。假设你的 `users` 表有一个可为空的 `github_token` 列，保存在 `User` 模型的 `*string` 字段中，并且你的设置页面允许用户粘贴 GitHub 令牌。下面这个处理器（位于已登录用户的路由上）会在存储之前加密 GitHub 令牌：

```go
package settings

import (
	"go.laravel.com/crypt"
	"go.laravel.com/db"
	"go.laravel.com/model"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"

	"app/models"
)

type GitHubToken struct {
	Token string `json:"token"`
}

func (f *GitHubToken) Rules() validation.Rules {
	return validation.For(f, rule.Field(&f.Token, rule.Required))
}

func StoreGitHubToken(r *web.Request) *web.Response {
	form, err := r.Validate[GitHubToken]()
	if err != nil {
		return web.Fail(err)
	}

	githubToken, err := crypt.EncryptString(r, form.Token)
	if err != nil {
		return web.Fail(err)
	}

	user := r.User[models.User]()
	if err := model.Update(r, user, db.Values{"github_token": githubToken}); err != nil {
		return web.Fail(err)
	}

	return web.Redirect("/settings")
}
```

<a name="decrypting-a-value"></a>
### 解密一个值

你可以用 `crypt.DecryptString` 解密值。当值无法解密时（例如有人修改了它，或者它是用你已经没有的密钥加密的），它会返回错误。下面这个处理器会解密上面处理器存储的令牌，并通过 [HTTP 客户端](/go/docs/http-client)用它调用 GitHub 的 API，以同步用户的仓库：

```go
import "go.laravel.com/httpclient"

func SyncRepositories(r *web.Request) *web.Response {
	user := r.User[models.User]()
	if user.GitHubToken == nil {
		return web.Redirect("/settings")
	}

	token, err := crypt.DecryptString(r, *user.GitHubToken)
	if err != nil {
		return web.Redirect("/settings").With("status", "Please connect your GitHub account again.")
	}

	if _, err := httpclient.Token(token).Get(r, "https://api.github.com/user/repos"); err != nil {
		return web.Fail(err)
	}

	return web.Redirect("/repositories")
}
```

当你不需要处理失败时，请把错误传给 `web.Fail`，请求会收到服务器错误。

<a name="encrypting-other-types"></a>
### 加密其他类型

要加密非字符串的值（例如结构体），请使用 `crypt.Encrypt`。它会加密任何可编码为 JSON 的值，而 `crypt.Decrypt` 会把它还原为你的类型。下面这个[社交登录](/go/docs/social-login)回调（位于已登录用户的路由上）会把 GitHub 签发的令牌存储到同一个可为空的 `github_token` 列中：

```go
package github

import (
	"go.laravel.com/auth/social"
	"go.laravel.com/crypt"
	"go.laravel.com/db"
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
)

func Callback(r *web.Request) *web.Response {
	profile, err := social.User(r, social.GitHub)
	if err != nil {
		return web.Fail(err)
	}

	githubToken, err := crypt.Encrypt(r, profile.Token)
	if err != nil {
		return web.Fail(err)
	}

	user := r.User[models.User]()
	if err := model.Update(r, user, db.Values{"github_token": githubToken}); err != nil {
		return web.Fail(err)
	}

	return web.Redirect("/repositories")
}
```

读回该列时，请在方括号中把加密时使用的类型传给 `crypt.Decrypt`：

```go
token, err := crypt.Decrypt[social.Token](r, *user.GitHubToken)
if err != nil {
	return web.Fail(err)
}

// Call GitHub with token.Access...
```

<a name="encrypting-model-columns"></a>
## 加密模型列

当你在[模型](/go/docs/models)上存储敏感值（例如在设置页面输入的第三方 API 令牌）时，请把字段声明为 `crypt.Encrypted[string]`。Laravel 会在创建或更新写入该值时加密它，并在查询加载模型时解密，因此你的代码处理的是明文，而数据库只存储密文。

密文比它加密的值更长，而且长度会变化，因此在迁移中把该列设为 `text` 类型，例如 `table.Text("github_token").Nullable()`。然后在模型上声明该字段。指针保存可为空的列，因此没有令牌的用户其字段为 `nil`：

```go
// models/user.go
package models

import "go.laravel.com/crypt"

type User struct {
	ID          int64                    `json:"id"`
	Name        string                   `json:"name"`
	GitHubToken *crypt.Encrypted[string] `json:"-" db:"github_token"`
}
```

`db` 标签指定了列名，因为字段名转成 snake case 后会变成 `git_hub_token`。

与[密码哈希](/go/docs/hashing#storing-hashes)一样，加密值不会出现在你的响应中。`Encrypted` 值会打印为 `Encrypted([redacted])`，并拒绝编码为 JSON，因此在给字段加上 `json:"-"` 标签之前，包含该模型的页面或 JSON 响应会报错。当响应需要明文值时，请自行传入。

创建或更新接受明文值。例如，下面这个处理器会存储从设置表单提交的 API 令牌：

```go
package settings

import (
	"go.laravel.com/db"
	"go.laravel.com/model"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"

	"app/models"
)

type GitHubToken struct {
	Token string `json:"token"`
}

func (f *GitHubToken) Rules() validation.Rules {
	return validation.For(f, rule.Field(&f.Token, rule.Required))
}

func StoreGitHubToken(r *web.Request) *web.Response {
	form, err := r.Validate[GitHubToken]()
	if err != nil {
		return web.Fail(err)
	}

	user := r.User[models.User]()
	if err := model.Update(r, user, db.Values{"github_token": form.Token}); err != nil {
		return web.Fail(err)
	}

	return web.Redirect("/settings")
}
```

要自行设置该字段，例如在调用 `model.Create` 之前，请用 `crypt.NewEncrypted` 包装明文值，例如 `user.GitHubToken = new(crypt.NewEncrypted(token))`。

加载后的模型在字段的 `Value` 中保存解密后的值，因此你可以把它传给任何接收 `string` 的函数：

```go
import "go.laravel.com/httpclient"

func SyncRepositories(r *web.Request) *web.Response {
	user := r.User[models.User]()
	if user.GitHubToken == nil {
		return web.Redirect("/settings")
	}

	_, err := httpclient.Token(user.GitHubToken.Value).
		Get(r, "https://api.github.com/user/repos")
	if err != nil {
		return web.Fail(err)
	}

	// ...

	return web.Redirect("/repositories")
}
```

加载时会先用当前密钥解密，然后依次尝试 `APP_PREVIOUS_KEYS` 中的每个密钥。当没有任何密钥能解密某个值时（例如它是由你已经没有的密钥加密的），查询会失败，并给出指明该列名的错误。

<a name="encrypted-lists-and-structs"></a>
### 列表与结构体

要加密列表或映射，请把字段声明为切片或映射的 `Encrypted`，例如 `crypt.Encrypted[[]string]` 或 `crypt.Encrypted[map[string]string]`，Laravel 会加密其 JSON。下面这个字段保存用户的二次验证恢复代码：

```go
RecoveryCodes *crypt.Encrypted[[]string] `json:"-"`
```

创建或更新接受明文切片，例如 `db.Values{"recovery_codes": codes}`，加载后的字段会把它保存在 `Value` 中，因此 `len(user.RecoveryCodes.Value)` 可以统计恢复代码数量。

要加密自己的结构体，请像处理 JSON 列那样为它的字段添加 `json` 标签。下面这个例子中，一个项目存储了它在每次部署后调用的 webhook 的 URL 和签名密钥：

```go
package models

import "go.laravel.com/crypt"

type DeployHook struct {
	URL    string `json:"url"`
	Secret string `json:"secret"`
}

type Project struct {
	ID         int64                        `json:"id"`
	DeployHook *crypt.Encrypted[DeployHook] `json:"-"`
}
```

更新接受明文结构体：

```go
hook := models.DeployHook{URL: url, Secret: secret}

if err := model.Update(r, &project, db.Values{"deploy_hook": hook}); err != nil {
	return web.Fail(err)
}
```

[社交登录](/go/docs/social-login)的 `social.Token` 类型也可以在 `crypt.Encrypted[social.Token]` 中用于存储 OAuth 令牌。`crypt.Encrypted[string]` 加密原始字符串，而其他类型会先编码为 JSON。

<a name="querying-encrypted-columns"></a>
### 查询加密列

由于对同一个值加密两次会产生不同的密文，数据库无法按加密值查找行。`Where("github_token", "=", token)` 之类的条件匹配不到任何行，不过 `WhereNull` 和 `WhereNotNull` 仍然可用。当你需要通过秘密（例如客户端发送的 API 密钥）查找行时，请在一个单独建索引的列中存储它的[哈希](/go/docs/authentication#stateless-authentication)，并改为查询该列。

<a name="re-encrypting-columns"></a>
### 用新密钥重新加密列

[轮换加密密钥](#rotating-your-encryption-key)之后，数据库中的值在再次写入之前仍会用旧密钥加密。`UsesPreviousKey` 会报告某个字段的值是否由之前的密钥解密。更新会跳过值未变化的列，但它总是会写入由之前密钥解密得到的字段，因此给该字段赋相同的值就会用当前密钥重新加密它。在从 `APP_PREVIOUS_KEYS` 中移除旧密钥之前，请重新加密仍需要它的行。例如，下面这个[命令](/go/docs/console#writing-commands)会把每个用户的 GitHub 令牌迁移到当前密钥：

```go
package commands

import (
	"context"

	"go.laravel.com/console"
	"go.laravel.com/db"
	"go.laravel.com/model"

	"app/models"
)

// ReencryptTokens encrypts every user's GitHub token with the current key.
type ReencryptTokens struct{}

func (*ReencryptTokens) Name() string { return "users:reencrypt-tokens" }

func (*ReencryptTokens) Description() string {
	return "Encrypt every user's GitHub token with the current key"
}

func (*ReencryptTokens) Run(ctx context.Context, c *console.Console) error {
	users := model.Query[models.User]().WhereNotNull("github_token")

	for user, err := range users.LazyByID(ctx, 100) {
		if err != nil {
			return err
		}
		if !user.GitHubToken.UsesPreviousKey() {
			continue
		}

		if err := model.Update(ctx, &user, db.Values{
			"github_token": user.GitHubToken.Value,
		}); err != nil {
			return err
		}
	}

	c.Success("Tokens re-encrypted.")

	return nil
}
```

按控制台指南中关于[注册命令](/go/docs/console#registering-commands)的部分所述，把该命令加入 `commands/commands.go` 的 `All` 列表，然后在部署新密钥之后运行它：

```shell
laravel users:reencrypt-tokens
```
