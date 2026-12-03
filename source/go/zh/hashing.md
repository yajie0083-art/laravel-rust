# 哈希

- [简介](#introduction)
- [配置](#configuration)
- [基本用法](#basic-usage)
    - [哈希密码](#hashing-passwords)
    - [存储哈希](#storing-hashes)
    - [验证密码是否与哈希匹配](#verifying-that-a-password-matches-a-hash)
    - [判断密码是否需要重新哈希](#determining-if-a-password-needs-to-be-rehashed)

<a name="introduction"></a>
## 简介

`hash` 包使用 bcrypt 对你的用户密码进行哈希。Bcrypt 是密码的理想选择，因为你可以调整哈希所需的时间，并随着硬件变快而提高它。哈希密码时慢一点是好事：每次猜测花费的时间越长，攻击者破解被窃取的哈希所需的时间就越长。

在大多数应用中，你不需要经常调用 `hash` 包。[认证](/go/docs/authentication)会在用户登录时检查密码哈希、自动升级它们，并在用户修改密码时哈希新密码。在你创建用户时（例如在注册处理器或填充器中），请自行调用 `hash.Make`。

<a name="configuration"></a>
## 配置

默认情况下，Laravel 使用 12 轮 bcrypt 哈希密码，这对大多数应用都合适。你可以通过 `BCRYPT_ROUNDS` 修改工作因子。每增加一轮，哈希所需的时间就翻倍：

```ini
BCRYPT_ROUNDS=12
```

使用 [`laraveltest.New`](/go/docs/testing#configuring-your-tests) 的测试（新应用中的测试就是这样）会自动使用 4 轮进行哈希，以保持速度。

<a name="basic-usage"></a>
## 基本用法

<a name="hashing-passwords"></a>
### 哈希密码

你可以通过传入上下文和密码调用 `hash.Make` 来哈希密码。它会使用 `BCRYPT_ROUNDS` 设置的轮数进行哈希，并返回要存入用户表的哈希。下面这个注册处理器会哈希表单中的密码并创建用户：

```go
package registrations

import (
	"go.laravel.com/hash"
	"go.laravel.com/model"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"

	"app/models"
)

type SignUp struct {
	Name     string `json:"name"`
	Email    string `json:"email"`
	Password string `json:"password"`
}

func (f *SignUp) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Name, rule.Required, rule.Max(255)),
		rule.Field(&f.Email, rule.Required, rule.Email),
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

	return web.Redirect("/login")
}
```

处理器传入 `r`。[填充器](/go/docs/seeding)、[命令](/go/docs/console)或[队列任务](/go/docs/queues)则传入它收到的 `ctx`：`hash.Make(ctx, "password")`。

<a name="password-length"></a>
#### 密码长度

Bcrypt 只使用密码的前 72 个字节，因此 `Make` 会用 `hash.ErrTooLong` 拒绝更长的密码，这会以 `422` 错误页面响应，而不是把用户送回表单。请像上面的注册表单那样，为密码字段添加 `hash.Password` 规则。这样长密码会改为验证失败，用户会在密码字段上看到 "The password field must not be greater than 72 bytes."。

`rule.Max(72)` 还不够，因为它按字符计数，而 ASCII 之外的字符会占用多个字节。例如，由 25 个日文字符组成的口令能通过 `rule.Max(72)`，但它实际占用 75 个字节。

<a name="storing-hashes"></a>
### 存储哈希

请把哈希存储在用户模型的 `string` 字段中，并给该字段加上 `json:"-"` 标签。新应用中位于 `models/user.go` 的 `User` 模型已经这样做了。下面是它省略其他字段后的样子：

```go
package models

type User struct {
	ID       int64  `json:"id"`
	Name     string `json:"name"`
	Email    string `json:"email"`
	Password string `json:"-"`
}
```

`json:"-"` 标签会让哈希不出现在任何包含该用户的 Inertia 页面和 JSON 响应中。没有它，这些响应会把用户的密码哈希发送到浏览器，因此请在任何保存哈希的字段上保留该标签。

<a name="verifying-that-a-password-matches-a-hash"></a>
### 验证密码是否与哈希匹配

`hash.Check` 会验证明文密码（例如来自表单的密码）是否与用户存储的哈希匹配。对于错误密码和无法读取的哈希，它都会返回 `false`：

```go
import "go.laravel.com/hash"

if hash.Check(form.Password, user.Password) {
	// The passwords match...
}
```

要让用户登录，请改用 [`auth.Attempt`](/go/docs/authentication#attempting-a-login)。它会为你检查密码，而且无论账户是否存在，失败所花的时间都相同。

<a name="determining-if-a-password-needs-to-be-rehashed"></a>
### 判断密码是否需要重新哈希

当你提高 `BCRYPT_ROUNDS` 时，数据库中已有的哈希会保持旧的轮数。对于轮数与当前设置不同的哈希，`hash.NeedsRehash` 会返回 `true`。请在 `Check` 接受密码之后立即重新哈希密码，此时你仍然持有明文：

```go
import (
	"go.laravel.com/db"
	"go.laravel.com/hash"
	"go.laravel.com/model"
	"go.laravel.com/web"
)

if hash.Check(form.Password, user.Password) {
	if hash.NeedsRehash(r, user.Password) {
		hashed, err := hash.Make(r, form.Password)
		if err != nil {
			return web.Fail(err)
		}

		if err := model.Update(r, &user, db.Values{"password": hashed}); err != nil {
			return web.Fail(err)
		}
	}

	// Log the user in...
}
```

`auth.Attempt` 会为你完成这件事，因此在提高 `BCRYPT_ROUNDS` 之后，每个用户的哈希会在他们下次登录时升级。新的哈希还会让用户从[其他设备](/go/docs/authentication#changing-a-password)退出登录，因此提高轮数会让每个用户的其他设备退出登录一次。
