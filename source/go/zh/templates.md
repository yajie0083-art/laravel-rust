# 模板

- [简介](#introduction)
- [显示数据](#displaying-data)
    - [转义](#escaping)
    - [缺失的数据](#missing-data)
    - [向脚本传递数据](#passing-data-to-scripts)
    - [字面花括号](#literal-braces)
    - [注释](#comments)
- [表达式](#expressions)
    - [值、字段与元素](#values-fields-and-items)
    - [运算符](#operators)
- [控制结构](#control-structures)
    - [if 语句](#if-statements)
    - [检查值](#checking-values)
    - [循环](#loops)
    - [循环索引](#the-loop-index)
    - [设置变量](#setting-variables)
- [布局](#layouts)
    - [包含视图](#including-views)
- [组件](#components)
    - [组件属性](#component-attributes)
- [Laravel 的辅助函数](#laravels-helpers)
    - [使用 Vite 加载资源](#assets-with-vite)
    - [URL](#urls)
    - [Head 元数据](#head-metadata)
    - [表单与 CSRF](#forms-and-csrf)
    - [验证错误与旧输入](#validation-errors-and-old-input)
    - [用户与权限](#users-and-abilities)
    - [功能开关](#feature-flags)
    - [会话数据](#session-data)
- [格式化值](#formatting-values)
    - [处理列表](#working-with-lists)
    - [自定义函数](#functions-of-your-own)
- [空白控制](#whitespace-control)
- [调试模板](#debugging-templates)

<a name="introduction"></a>
## 简介

大多数页面需要的不只是固定的 HTML。例如，订单页面会列出已登录用户的订单，注册表单会显示上一次提交产生的错误，而每个页面都共享相同的页头和页脚。Laravel 的[视图](/go/docs/views)是用 Go 的 [`html/template`](https://pkg.go.dev/html/template) 包编写的，它为你提供了条件、循环、布局和组件，并针对每个值出现的位置进行转义。Laravel 还添加了大多数页面共用的辅助函数，例如链接到路由、保护表单和加载资源。

> [!NOTE]
> 要了解视图文件放在哪里以及处理器如何向它们传递数据，请参阅[视图指南](/go/docs/views)。完整的模板语言参考请查阅 [`text/template`](https://pkg.go.dev/text/template) 包的文档，`html/template` 与其共用语法。

<a name="displaying-data"></a>
## 显示数据

要显示传给视图的数据，请用双花括号包住它。视图从处理器接收一个值，视图称它为 `.`，而 `.Title` 读取该值的 `Title` 字段。例如，如果处理器返回 `web.View("posts.show", post)`，你的模板可以这样显示文章：

```html
<!-- resources/views/posts/show.html -->

<article>
    <h1>{{.Title}}</h1>
    <p>{{.Votes}} votes</p>
</article>
```

花括号内可以使用任何[表达式](#expressions)，包括传给[格式化函数](#formatting-values)的值：

```html
Hello, {{.User.Name | upper}}. You have {{len .Orders}} orders.
```

你也可以在 HTML 属性中显示值，例如图片的 URL 或 alt 文本。像在普通 HTML 中一样给属性值加引号：

```html
<img src="{{.User.AvatarURL}}" alt="{{.User.Name}}">
```

每个视图还可以用 `config` 读取应用的名称、URL 和其他设置，例如 `{{config.App.Name}}`。

<a name="escaping"></a>
### 转义

每个值都会根据其出现的位置进行转义，因此包含 `<script>` 标签的用户输入会显示为文本，绝不会执行。用户输入的 `javascript:` 链接会渲染为 `#ZgotmplZ`，指向空处；`style` 属性中的值也无法添加用户指定的背景图片。布尔值显示为 `true` 或 `false`，例如 `aria-expanded="{{.Open}}"`。

切片会按 Go 自己的格式显示，例如 `[go web]`。要把列表显示为可读的文本，请用 `join` 连接它的元素：`{{.Tags | join ", "}}`。

要按原样显示你信任的 HTML（例如你自己 Markdown 渲染器的输出），请从处理器中以 `template.HTML` 的形式传入。要了解更多，请参阅视图指南的[传递 HTML 标记](/go/docs/views#passing-markup)一节。

<a name="missing-data"></a>
### 缺失的数据

当视图读取其数据中不存在的字段时（例如拼错的 `{{.Titel}}`），渲染会失败。当视图通过 nil 指针读取字段时也会失败，例如在为访客显示的页面上，`User` 为 nil 却读取 `{{.User.Name}}`。要只在值存在时显示内容，请使用 `with`。当值为空或 nil 时它会跳过主体，而在主体内部，`.` 就是该值：

```html
{{with .User}}
    Hello, {{.Name}}
{{else}}
    Hello, guest
{{end}}
```

映射更宽容一些，不存在的键会渲染出空内容。单独显示一个 nil 指针会渲染为 `<nil>`，因此请用 `default` 为可空列提供回退值：

```html
<p>{{.Bio | default "No bio yet."}}</p>
```

<a name="passing-data-to-scripts"></a>
### 向脚本传递数据

有时页面上的脚本需要处理器提供的数据，例如图表的各个数据点。在 `<script>` 元素内，值会以 JavaScript 值的形式写出，因此切片会变成数组，字符串会加上引号：

```html
<script>
    const points = {{.Points}};
</script>
```

对于承载 JavaScript 的属性（例如 Alpine 的 `x-data`），请用 `json` 把值编码为 JSON。始终给该属性加引号：

```html
<div x-data="{{json .Chart}}"></div>
```

> [!WARNING]
> 不要在 `<script>` 元素内使用 `json`。视图在那里已经把值写为 JavaScript，因此 `json` 的输出会以带引号的字符串形式到达，而不是对象。

<a name="literal-braces"></a>
### 字面花括号

一些前端库（例如 Vue）也在标记中使用 `{{ ... }}`。要把这些花括号写入页面而不是让视图读取它们，请把它们作为字符串输出。反引号中的字符串会保持内部的一切原样，因此你可以在其中书写较长的标记，而不必逐个转义花括号：

```html
<div id="app">{{`{{ message }} from {{ sender }}`}}</div>
```

<a name="comments"></a>
### 注释

`html/template` 会移除视图中的所有 HTML 注释，因此 `<!-- ... -->` 永远不会到达浏览器。当你想给下一位编辑视图的人留一条说明时，请改为编写模板注释：

```html
{{/* The public page of a published post. */}}
<h1>{{.Title}}</h1>
```

如果邮件视图需要 Outlook 的条件注释，请用 [`mso`](/go/docs/mail#outlook) 函数编写它们。

<a name="expressions"></a>
## 表达式

<a name="values-fields-and-items"></a>
### 值、字段与元素

字符串使用双引号，或者用反引号表示保留反斜杠原样的原始字符串。数字和布尔值 `true`、`false` 按 Go 的写法书写。模板没有列表和映射的语法，因此请用 `list` 和 `dict` 构建它们：

```html
{{"Hello"}} {{`C:\Reports`}} {{42}} {{3.14}} {{true}}

{{$zones := list "UTC" "America/Chicago"}}
{{$sizes := dict "small" 12 "large" 18}}
```

用点读取字段或映射的键。当键不是合法的名称时（例如 `first-name`），或者你想按位置读取列表的元素时，请使用 `index`。位置从 0 开始，`last` 返回列表的最后一个元素。`slice` 取列表的一部分，`len` 统计元素个数：

```html
{{.User.Name}}
{{.Settings.theme}}
{{index .Settings "first-name"}}
{{(index .Orders 0).Number}}
{{(last .Orders).Number}}
{{slice .Items 1 3 | join ", "}}
{{len .Orders}}
```

字段也可以是方法。没有参数的方法像字段一样读取，带参数的方法把参数写在方法名之后、以空格分隔，例如 `{{.CreatedAt.Format "January 2, 2006"}}`。如果方法同时返回值与错误，当错误不为 nil 时渲染会失败。

<a name="operators"></a>
### 运算符

模板没有 `==` 或 `+` 之类的运算符。比较和逻辑都是函数，与所有函数一样，参数写在函数名之后：

| 函数 | 含义 |
| --- | --- |
| `eq` `ne` `lt` `le` `gt` `ge` | 比较：`eq .Status "paid"`。`eq` 也可以接收多个值，第一个值与其中任意一个匹配即通过：`eq .Status "paid" "refunded"`。 |
| `and` `or` `not` | 布尔逻辑。`and` 在第一个空值处停止，因此 `and .User .User.Verified` 对访客是安全的。 |
| `print`, `printf` | 把值拼接为文本：`print "Order #" .ID`，或者像 `fmt.Sprintf` 一样格式化：`printf "%.2f" .Average`。 |
| `x \| function` | 管道，把 `x` 作为函数的最后一个参数传入：`.Name \| upper`。 |
| `(...)` | 在另一个调用内分组一个调用：`len (index .Orders 0).Items`。 |

比较不同类型的值（例如数字 `1` 与文本 `"1"`）会使渲染失败，并报出 “incompatible types for comparison”。模板没有算术运算，因此请用[列表函数](#working-with-lists)中的 `sum` 对值求和，或者在处理器中算好再传入。要在两个值之间做内联选择，请写一个简短的 `if`，例如 `{{if .Active}}Active{{else}}Inactive{{end}}`。

<a name="control-structures"></a>
## 控制结构

<a name="if-statements"></a>
### if 语句

大多数页面会根据数据展示不同的内容，例如为还没有下过订单的客户显示一条消息。用 `if`、`else if` 和 `else` 选择要渲染的内容：

```html
{{if eq (len .Orders) 1}}
    <p>You have one order.</p>
{{else if .Orders}}
    <p>You have {{len .Orders}} orders.</p>
{{else}}
    <p>You haven't ordered anything yet.</p>
{{end}}
```

用 `not` 取反条件，例如 `{{if not .User.Verified}}`。

要只在某个环境中渲染内容（例如生产环境中的统计脚本），请比较 `config` 中的应用[环境](/go/docs/configuration#determining-the-current-environment)：

```html
{{if eq config.App.Env "production"}}
    <script defer src="/js/analytics.js"></script>
{{end}}
```

<a name="checking-values"></a>
### 检查值

当值不为空时条件成立，因此 `{{if .Orders}}` 检查是否有任何订单，`{{if .Coupon}}` 检查是否设置了 `*Coupon`。以下值被视为空：

| 值 | 为空的条件 |
| --- | --- |
| 布尔值 | 为 `false`。 |
| 数字 | 为 `0`。 |
| 字符串 | 为 `""`。 |
| 切片或映射 | 没有元素，或为 nil。 |
| 指针或接口 | 为 nil。 |

结构体永远不会为空，即使是零值 `time.Time`。要检查时间是否已设置，请调用它的 `IsZero` 方法，例如 `{{if not .ShippedAt.IsZero}}`，或者把可空列存储为 `*time.Time`，当列为 `NULL` 时它是 nil。

<a name="loops"></a>
### 循环

要渲染列表，请用 `range` 遍历切片、映射或数字。循环内部，`.` 是当前元素，`$` 仍然是视图的数据。你可以给元素命名，例如 `$user`，并添加一个在没有可循环内容时渲染的 `else`：

```html
<ul>
    {{range $user := .Users}}
        <li>{{$user.Name}} of {{$.Team.Name}}</li>
    {{else}}
        <li>No users yet.</li>
    {{end}}
</ul>
```

要同时遍历映射的键和值，请同时命名两者。映射按键的顺序遍历，因此每次渲染得到的列表都相同：

```html
{{range $name, $score := .Scores}}
    {{$name}}: {{$score}}
{{end}}
```

你可以用 `{{continue}}` 跳过某个元素，或用 `{{break}}` 提前结束循环：

```html
{{range .Users}}
    {{if not .Active}}{{continue}}{{end}}
    {{if gt .Rank 10}}{{break}}{{end}}

    <li>{{.Name}}</li>
{{end}}
```

<a name="the-loop-index"></a>
### 循环索引

当为切片命名两个变量时，第一个是元素的索引，从 0 开始。索引只在第一个元素时为空，因此 `{{if $i}}` 会在除第一个元素之外的每个元素之前写出分隔符：

```html
{{range $i, $tag := .Tags}}{{if $i}}, {{end}}{{$tag}}{{end}}
```

要标记第一个元素，请把它的索引与 `0` 比较，例如 `<li class="{{if eq $i 0}}first{{end}}">`。

<a name="setting-variables"></a>
### 设置变量

当一个值要被使用多次时（例如订单总额），请用 `:=` 把它赋给变量：

```html
{{$total := sum "Total" .Orders}}
<p>Total: {{$total}}</p>
```

要在之后再改变变量，请用 `=` 赋值。在循环内改变的变量会在下一个元素以及循环之后保留新值，因此循环可以记住上一个元素。例如，下面按状态排序的订单列表会在状态变化时显示一个标题：

```html
{{$status := ""}}
{{range .Orders}}
    {{if ne .Status $status}}
        <h2>{{title .Status}}</h2>
        {{$status = .Status}}
    {{end}}

    <p>#{{.Number}}</p>
{{end}}
```

`with` 则是在它的主体内把 `.` 设为一个值，并在该值为空时跳过主体：

```html
{{with .Coupon}}<p>Coupon {{.Code}} applied.</p>{{end}}
```

如果需要的不止一点逻辑，请编写一个[自定义函数](#functions-of-your-own)，或者在处理器中算好值再传入。

<a name="layouts"></a>
## 布局

应用中的大多数页面共享相同的外层结构，例如页头、导航栏和页脚。在布局中定义一次这个共享结构，并用 `block` 标记每个由页面填充的位置。区块内部的标记就是它的默认内容：

```html
<!-- resources/views/layout.html -->

<!DOCTYPE html>
<html lang="en">
    <head>
        <meta charset="utf-8">
        {{head}}
        {{vite "resources/css/app.css"}}
    </head>
    <body>
        {{block "sidebar" .}}
            <nav><a href="/users">Users</a></nav>
        {{end}}

        <main>
            {{block "content" .}}{{end}}
        </main>
    </body>
</html>
```

然后每个页面用 `template` 渲染该布局，并用 `define` 填充它需要的区块：

```html
<!-- resources/views/users/index.html -->

{{template "layout" .}}

{{define "content"}}
<ul>
    {{range .Users}}
        <li>{{.Name}}</li>
    {{end}}
</ul>
{{end}}
```

页面没有定义的任何区块都会保留布局的默认内容，例如上面的侧边栏。Laravel 会把每个视图与它包含的文件一起解析，因此 `users.index` 定义的 `content` 绝不会出现在其他页面中。要在某个页面上替换侧边栏，也请定义该区块：

```html
{{define "sidebar"}}<p>Filter users by role.</p>{{end}}
```

页面的区块会完全替换布局的默认内容。要保留默认导航并在此基础上添加内容，请把导航移到它自己的视图中，并从布局和页面中[包含它](#including-views)。

`head` 会通过应用的标题模板渲染页面的 `<title>`（例如 `Users · Laravel`），以及页面 [head 元数据](/go/docs/head)设置的描述和社交标签。页面也可以通过给 `head` 传入标题来设置自己的标题，例如 `{{head "Users"}}`。`head` 会在你调用它的位置写出标签，因此在页面的 `content` 区块内调用会把标签放进 `<body>`。要让页面设置标题，请把布局的 `head` 调用包在它自己的区块中：

```html
{{block "head" .}}{{head}}{{end}}
```

然后页面定义 `head` 区块，并可以根据自己的数据构建标题：

```html
{{define "head"}}{{head (print "Orders for " .Customer.Name)}}{{end}}
```

布局可以继承另一个布局。例如，`resources/views/admin/layout.html` 可以渲染 `layout`，并把 `content` 定义为管理菜单后跟 `{{block "admin" .}}{{end}}`。随后每个管理页面渲染 `admin.layout` 并填充 `admin` 区块。任何区块也可以单独渲染为[片段](/go/docs/views#rendering-fragments)，例如 htmx 原地替换的表单。

<a name="including-views"></a>
### 包含视图

有些标记会在页面内重复，例如列表中每篇文章的卡片。要把一个视图包含到另一个视图中，请用 `template` 指定视图名称，并传入它需要的数据：

```html
{{range .Posts}}
    {{template "posts.card" .}}
{{end}}
```

`template` 只传递一个值。要传递多个值，请用 `dict` 构建一个映射，它按对接收名称和值：

```html
{{template "posts.card" (dict "Post" . "Compact" true)}}
```

`template` 接受的是视图中写出的视图名称，而不是来自数据的值。要在运行时选择视图（例如为某些套餐使用单独的页面），请在处理器中选择名称。具体做法请参阅视图指南的[判断视图是否存在](/go/docs/views#determining-if-a-view-exists)一节。

<a name="components"></a>
## 组件

大多数应用会在许多页面中重复小块标记，例如按钮和卡片。把每一块写一次，作为 `resources/views/components` 下的视图，然后在需要的地方包含它。包裹其他标记的组件（例如包住其内容的卡片）会把那段标记作为它的一个值：

```html
<!-- resources/views/components/card.html -->

<section class="card">
    <h2>{{.Title}}</h2>
    {{.Content}}
</section>
```

视图无法在 `template` 调用内写出卡片的内容。页面改为把每张卡片的内容写成一个自己的区块，`render` 会把该区块转换为 HTML 供卡片显示。区块读取你传给 `render` 的数据，在本例中就是页面自身的数据：

```html
{{template "components.card" (dict "Title" "Orders" "Content" (render "orders" .))}}
{{template "components.card" (dict "Title" "Invoices" "Content" (render "invoices" .))}}

{{define "orders"}}<p>{{len .Orders}} this week</p>{{end}}
{{define "invoices"}}<p>{{len .Invoices}} unpaid</p>{{end}}
```

`render` 在渲染区块时会转义区块中的值，因此卡片会显示 `render` 返回的 HTML，而不会再次转义它。

<a name="component-attributes"></a>
### 组件属性

可复用的组件通常需要接受额外的 HTML 属性，例如 `class` 或 `data-` 属性。把属性作为映射接收，并用 `merge` 把它们写到组件的元素上，`merge` 会添加组件的默认值。页面传入的 `class` 或 `style` 会追加到默认值上，页面传入的其他属性则会替换默认值：

```html
<!-- resources/views/components/button.html -->

<button {{merge .Attrs (dict "type" "button" "class" "btn")}}>{{.Label}}</button>
```

```html
{{template "components.button" (dict
    "Label" "Ship order"
    "Attrs" (dict "type" "submit" "class" "mr-2" "data-order" .ID "disabled" (not .CanShip))
)}}
```

```html
<button class="btn mr-2" data-order="42" disabled type="submit">Ship order</button>
```

`merge` 会像 `{{...}}` 一样转义每个属性的值。值为 `true` 时会写出裸露的名称，例如 `disabled`，值为 `false` 时则省略该属性。

<a name="laravels-helpers"></a>
## Laravel 的辅助函数

Laravel 为每个视图提供了一些函数，用于大多数页面共用的工作，例如加载资源、生成 URL、渲染 head 元数据、保护表单和读取会话数据。每个辅助函数都会从渲染中读取它需要的内容（例如当前请求），因此你不需要自己把请求传递进去。

每个辅助函数在 `web.View` 渲染的视图中都可用，在 [`view.Render`](/go/docs/views#rendering-a-view-to-a-string) 带请求渲染的视图中也可用。[邮件视图](/go/docs/mail#mail-views)，或者由任务或命令渲染的视图没有请求。在那里，读取请求的辅助函数会使渲染失败：`csrfField`、`csrfToken`、`old`、`selected`、`checked`、`error`、`errors`、`session`、`auth`、`guest`、`can`、`cannot` 和 `head`。其他辅助函数仍然可用：`user` 返回空，`feature` 对应用级功能开关有效，或者在你传入作用域时有效，`route` 和 `url` 会构建以 `APP_URL` 开头的 URL，而 `vite`、`viteAsset` 和 `vendorAsset` 只需要应用本身。

<a name="assets-with-vite"></a>
### 使用 Vite 加载资源

你的布局通过 [Vite](/go/docs/vite) 加载脚本和样式。`vite` 会为你的入口文件写出 `<script>` 和 `<link>` 标签，在开发服务器运行时指向它，否则指向生产构建。对于 React 入口，请在 `vite` 之前调用 `viteReactRefresh`。`viteAsset` 返回 Vite 已添加版本号的图片或字体 URL：

```html
<head>
    {{viteReactRefresh}}
    {{vite "resources/css/app.css" "resources/js/app.tsx"}}
</head>
<img src="{{viteAsset "resources/images/logo.png"}}" alt="Acme">
```

要了解如何运行 Vite、列出入口文件，以及给自定义脚本传入请求的 `cspNonce`，请参阅[资源打包指南](/go/docs/vite)。

<a name="urls"></a>
### URL

手写 URL 意味着路由路径变化时要修改每个视图。请改用 `route` 为[命名路由](/go/docs/routing#named-routes)构建 URL，它会使用请求到达时的主机。路由参数按名称和值成对传入。不在路由路径中的参数会放入查询字符串：

```html
<a href="{{route "posts.show" "post" .ID}}">{{.Title}}</a>
<a href="{{route "posts.index" "page" 2}}">Next page</a>
```

如果路由不存在或缺少参数，渲染会失败，因此损坏的链接会在测试中表现为错误，而不是站点上的死链。要了解如何编写这些测试，请参阅视图指南的[测试视图](/go/docs/views#testing-views)一节。

对于没有路由名称的路径（例如由 `route.View` 注册的页面），`url` 会构建完整 URL，例如 `{{url "/about"}}`。要链接到[扩展包](/go/docs/packages#assets)提供的资源，请调用 `vendorAsset`，例如 `{{vendorAsset "inspire" "inspire.css"}}`。要渲染分页器的页面链接，请包含 Laravel 的 `pagination::links` 视图，例如 `{{template "pagination::links" .Posts}}`。要了解更多，请参阅分页指南的[在视图中渲染链接](/go/docs/pagination#rendering-links-in-views)一节。

<a name="head-metadata"></a>
### Head 元数据

`head` 函数会根据页面的 [head 元数据](/go/docs/head)渲染标题、描述和社交标签。请在布局的 `<head>` 元素内调用它：

```html
<head>
    <meta charset="utf-8">
    {{head}}
</head>
```

处理器在返回视图之前用 `head.Merge` 自定义页面的元数据，例如 `head.Merge(r, head.Head{Title: "Users"})`。要让页面在布局内部设置标题，请参阅[布局](#layouts)一节。

<a name="forms-and-csrf"></a>
### 表单与 CSRF

每个向应用提交数据的表单都必须包含 [CSRF](/go/docs/csrf) 令牌，`csrfField` 会写出保存该令牌的隐藏 `_token` 字段。HTML 表单只能发送 `GET` 和 `POST`，因此更新或删除记录的表单还要用 `methodField` 添加路由期望的方法：

```html
<form method="POST" action="{{route "posts.update" "post" .ID}}">
    {{csrfField}}
    {{methodField "PUT"}}

    <!-- ... -->
</form>
```

`csrfToken` 返回 CSRF 令牌本身，供在 `X-CSRF-TOKEN` 请求头中发送它的 JavaScript 使用。要了解更多从 JavaScript 发送 CSRF 令牌的内容，请参阅 CSRF 防护指南的 [JavaScript 与 Inertia](/go/docs/csrf#javascript-and-inertia)一节。

<a name="validation-errors-and-old-input"></a>
### 验证错误与旧输入

表单未通过[验证](/go/docs/validation)后，Laravel 会把用户重定向回表单。`error` 返回字段的第一条错误消息，字段没有错误时返回 `""`；`old` 返回用户输入的内容，因此页面可以同时显示两者：

```html
<label for="title">Title</label>
<input id="title" name="title" value="{{old "title"}}">

{{with error "title"}}<p class="error">{{.}}</p>{{end}}
```

嵌套字段用点命名，例如 `{{old "address.city"}}`。`old` 永远不会返回密码字段。

编辑表单以记录的当前值开始。把当前值作为默认值传给 `old`，无论它是什么类型，字段就会在用户提交表单之前显示该值。数字会显示为文本，`nil` 指针则什么都不显示。提交失败后，字段显示用户输入的内容，而用户清空的字段会保持为空：

```html
<input name="title" value="{{old "title" .Book.Title}}">
<input name="pages" value="{{old "pages" .Book.Pages}}">
<textarea name="notes">{{old "notes" .Book.Notes}}</textarea>
```

下拉菜单和复选框需要多做一些，因为每个选项要自行决定是否被选中。对于下拉菜单，`selected` 报告某个选项是否为该字段的选中值，依据是用户提交的内容，否则是当前值。对于复选框和单选按钮，`checked` 根据同样的两个来源报告选框是否被选中。值在显示为相同文本时即视为匹配，因此数字 `3` 匹配提交的文本 `"3"`，而列表（例如文章的标签）匹配它的任意一个元素：

```html
<select name="rating">
    {{range $rating := seq 5}}
        <option
            value="{{$rating}}"{{if selected "rating" $rating $.Book.Rating}} selected{{end}}
        >{{$rating}}</option>
    {{end}}
</select>

{{range .AllTags}}
    <input type="checkbox" name="tags[]" value="{{.}}"{{if checked "tags" . $.Post.Tags}} checked{{end}}>
{{end}}
```

单个复选框可以接受 `bool` 作为当前值，或者在尚未勾选的新表单上取 `false`。浏览器不会为未勾选的选框发送任何内容，因此请在选框之前放一个同名的隐藏字段。提交失败后，如果用户取消了勾选，选框也会保持未勾选：

```html
<input type="hidden" name="published" value="0">
<input
    type="checkbox"
    name="published"
    value="1"{{if checked "published" 1 .Post.Published}} checked{{end}}
>
```

要在表单上方列出所有错误消息，请遍历 `errors`。它会按表单结构体声明字段的顺序列出字段，因此列表从上到下读起来与表单一致：

```html
{{with errors}}
    <ul class="errors">
        {{range .}}{{range .Messages}}<li>{{.}}</li>{{end}}{{end}}
    </ul>
{{end}}
```

如果页面有[多个表单](/go/docs/validation#pages-with-several-forms)，且它们的错误放在具名错误包中，请把错误包名称放在最后，例如 `{{error "email" "login"}}` 和 `{{errors "login"}}`。要了解如何在不重定向的情况下显示表单错误（例如 htmx 原地替换的表单），请参阅视图指南的[渲染片段](/go/docs/views#rendering-fragments)一节。

<a name="users-and-abilities"></a>
### 用户与权限

大多数布局会给已登录用户显示不同的内容，例如用他们的名字代替 **Log in** 链接。`auth` 报告用户是否已登录，`guest` 报告访客是否为客人。`user` 返回已登录用户，访客则返回空，因此 `with` 只在存在用户时显示用户名：

```html
<nav>
    {{with user}}
        <span>{{.Name}}</span>
    {{else}}
        <a href="{{route "login"}}">Log in</a>
    {{end}}
</nav>
```

有些链接只对有权访问它们的用户有意义，例如作者阅读自己的文章时显示的 **Edit**。要只向这些用户显示链接，请把[权限](/go/docs/authorization)传给 `can`，`cannot` 则相反。视图只能调用你提供给它的函数，因此请把你的策略添加到 `bootstrap/app.go` 的 `ViewFuncs` 中，如[自定义函数](#functions-of-your-own)一节所示。视图中的值不是指针，因此请以值的形式接收文章，并把它的地址传给策略：

```go
"updatePost": func(post models.Post) auth.Ability[models.User] { return policies.UpdatePost(&post) },
```

```html
{{range .Posts}}
    <article>
        <h2>{{.Title}}</h2>
        {{if can (updatePost .)}}<a href="{{route "posts.edit" "post" .ID}}">Edit</a>{{end}}
    </article>
{{end}}
```

`can` 检查权限的方式与处理器中的 `auth.Can` 相同，因此你的处理器不需要自行判断用户能编辑哪些文章。

> [!WARNING]
> 隐藏链接并不能保护它背后的操作。该操作的处理器仍然必须调用 [`auth.Authorize`](/go/docs/authorization#checking-abilities)。

<a name="feature-flags"></a>
### 功能开关

要根据[功能开关](/go/docs/feature-flags)显示或隐藏页面的一部分，请用开关的存储名称调用 `feature`。它会为已登录用户检查该开关（应用级开关则全局检查），在未启用时返回该类型的零值（例如 `false` 或 `""`），启用时返回开关的值。对于作用于其他模型（例如团队）的开关，请把作用域作为第二个参数传入：

```html
{{if feature "new_api"}}
	<a href="/api/docs">Try the new API</a>
{{end}}

{{if feature "billing_v2" .Team}}
	<a href="/billing">Manage billing</a>
{{end}}
```

<a name="session-data"></a>
### 会话数据

表单保存后，你经常需要显示一条由重定向[闪存](/go/docs/responses#redirecting-with-flashed-session-data)到会话中的状态消息。`session` 从会话中读取一个值，会话中没有该值时返回空，因此 `with` 会跳过它的主体：

```html
{{with session "status"}}<div class="alert">{{.}}</div>{{end}}
```

`shared` 读取中间件与所有视图共享的值，例如用户所在的团队，例如 `{{with shared "team"}}{{.Name}}{{end}}`。要了解如何共享这样的值，请参阅视图指南的[与所有视图共享数据](/go/docs/views#sharing-data-with-all-views)一节。

`csrfField`、`csrfToken`、`old`、`selected`、`checked`、`error` 和 `session` 需要会话。在 `web` 中间件组之外的路由上，它们会渲染或返回空。

<a name="formatting-values"></a>
## 格式化值

值在到达页面之前通常需要格式化，例如按客户的格式显示日期，或以标题大小写显示名称。Laravel 为每个视图提供了大多数页面需要的格式化函数。接受选项的函数把值放在最后，因此你也可以用 `|` 通过管道传入值，并从左到右串联多个管道：

```html
<tr>
    <td>{{title .CustomerName}}</td>
    <td>{{.Status | upper}}</td>
    <td>{{date "Jan 2, 15:04" .PlacedAt}}</td>
    <td>{{forHumans .CreatedAt}}</td>
    <td>{{.Notes | default "No notes"}}</td>
    <td>{{pluck "Email" .Users | join ", "}}</td>
</tr>
```

| 函数 | 结果 |
| --- | --- |
| `upper`、`lower` | 值的大写或小写文本。 |
| `title` | 每个单词首字母大写：`{{title "a nice title"}}` 渲染为 `A Nice Title`。 |
| `date` | 按 [layout](https://pkg.go.dev/time#pkg-constants) 格式化 `time.Time`，默认是 `January 2, 2006`，除非你另行指定：`{{date "Jan 2, 15:04" .PlacedAt}}`。在 layout 之后给出位置即可按该时区显示：`{{date "Jan 2, 15:04" "America/Chicago" .PlacedAt}}`。对于只保存日期而非时刻的 `date` 列，请省略位置。 |
| `forHumans` | 某个时间距今多久（过去或将来）：`3 minutes ago` 或 `in 2 hours`。 |
| `compactForHumans` | 某个时间距今多久（过去或将来），使用缩写的单位：`{{compactForHumans .CreatedAt}}` 渲染为 `3m ago` 而不是 `3 minutes ago`。 |
| `now` | 应用时钟上的当前时间，测试中的[时间旅行](/go/docs/testing#time-travel)会移动它：`{{date "2006" now}}`。 |
| `default` | 空值的回退值，例如 `""`、`0`、`nil` 或零值 `time.Time`：`{{.Bio \| default "No bio yet."}}`。 |
| `round` | 把数字舍入为整数，或舍入到你指定的小数位：`{{round 2 .Average}}`。[`numeric.Decimal`](/go/docs/database#dates-times-and-decimals) 会精确舍入并保留这些小数位，因此 `19.5` 的 `{{round 2 .Price}}` 是 `19.50`。 |

`date`、`forHumans` 和 `compactForHumans` 也接受 [`date.Date`](/go/docs/time#calendar-dates)。两种相对格式都会把今天的日期显示为 `today`。三者对 nil 或零值的 `time.Time` 或 `date.Date` 都渲染空内容，因此可空列或空的创建表单模型不需要在它外面套 `if`。

<a name="working-with-lists"></a>
### 处理列表

页面经常需要与处理器加载时形状不同的列表，例如按状态分组的订单。Laravel 为每个视图添加了以下列表函数：

| 函数 | 结果 |
| --- | --- |
| `list` | 由你提供的值组成的列表，例如固定选项：`{{range list "UTC" "America/Chicago"}}`。 |
| `join` | 把元素作为文本，用分隔符连接：`{{.Tags \| join ", "}}`。 |
| `first`、`last` | 第一个或最后一个元素，空列表则返回空。 |
| `sort` | 按顺序排列元素，或按某个字段排序：`{{range sort "Name" .Users}}`。 |
| `reverse`、`unique` | 按相反顺序排列元素，或去除重复项。 |
| `pluck` | 取出每个元素的某个字段：`{{pluck "Email" .Users \| join ", "}}`。 |
| `groupBy` | 把共享某个字段的元素分组，每组带有其 `Key` 和 `Items`。 |
| `batch` | 把元素按指定大小分成多行，用于网格布局：`{{range batch 3 .Products}}`。 |
| `sum`、`min`、`max` | 数字或某个字段的总和、最小值或最大值：`{{sum "Total" .Orders}}`。 |
| `seq` | 从 1 到某个末尾数字，或从某个数字到另一个数字：`{{range seq 1 5}}`。 |

字段可以是嵌套字段（例如 `Author.Name`），也可以是映射的键。以 [`numeric.Decimal`](/go/docs/database#dates-times-and-decimals) 保存的金额可用于每个函数，因此 `sum` 会精确相加，`sort`、`min` 和 `max` 会把它们作为数字比较。空列表的 `min` 和 `max` 返回空，因此请配合 `default` 或 `with` 使用。

例如，下面的订单页面按状态对订单分组，并显示每组的总计：

```html
{{range groupBy "Status" .Orders}}
    <h2>{{title .Key}} ({{len .Items}})</h2>
    <p>Total: {{sum "Total" .Items | round 2}}</p>
    <ul>
        {{range .Items}}<li>#{{.Number}}</li>{{end}}
    </ul>
{{end}}
```

<a name="functions-of-your-own"></a>
### 自定义函数

当内置函数无法满足你的需求时（例如为客户命名订单的状态），请在 `bootstrap/app.go` 的 `ViewFuncs` 选项中添加自己的函数。每个函数都是普通的 Go 函数。`ViewFuncs` 接收 `ctx`，即每次渲染的上下文，因此需要请求或应用的函数会像 Laravel 的辅助函数一样从 `ctx` 中读取它们：

```go
// bootstrap/app.go
ViewFuncs: func(ctx context.Context) template.FuncMap {
	return template.FuncMap{
		"statusLabel": orders.StatusLabel,
		"daysLeft": func(end time.Time) int {
			return int(end.Sub(date.Now(ctx)).Hours() / 24)
		},
	}
},
```

```html
<p>{{statusLabel .Status}}</p>
<p>{{daysLeft .Trial.EndsAt}} days left in your trial.</p>
```

`daysLeft` 用 `date.Now(ctx)` 从应用的时钟读取时间，因此测试中的[时间旅行](/go/docs/testing#time-travel)也会移动它。

`str`、`number` 和 `date` 包提供的函数比每个视图默认获得的更多，例如用于缩短描述的 `str.Limit` 和用于显示金额的 `number.Cents`。你也可以把它们中的任何一个添加到 `ViewFuncs`。泛型函数需要在方括号中指定类型，例如 `number.Cents[int64]`：

```go
ViewFuncs: func(ctx context.Context) template.FuncMap {
	return template.FuncMap{
		"limit":  str.Limit,
		"plural": str.Plural,
		"cents":  number.Cents[int64],
	}
},
```

```html
<td>{{limit .Description 60}}</td>
<td>{{len .Items}} {{plural "item" (len .Items)}}</td>
<td>{{cents .TotalCents "USD"}}</td>
```

要查找可以添加的其他函数，例如 `str.Excerpt`、`number.FileSize` 和 `date.ForHumans`，请参阅[字符串与数字指南](/go/docs/strings)和[日期与时间指南](/go/docs/time)。

视图会把每个值原样传给函数，不做转换。因此接受 `string` 的函数会在具名字符串类型（例如 `type Status string`）上失败，渲染会以错误 “wrong type for value; expected string” 停止。要接受这类值，请接收 `any` 并用 `fmt.Sprint` 格式化该值，或者接收你自己的类型：

```go
"headline": func(value any) string { return str.Headline(fmt.Sprint(value)) },
```

如果你的函数与 Laravel 的某个辅助函数同名，视图会改用你的函数。扩展包可以用 `app.ViewFuncs` 为所有视图添加函数。要了解更多，请参阅扩展包指南的[扩展包可以添加什么](/go/docs/packages#what-a-package-can-add)一节。

<a name="whitespace-control"></a>
## 空白控制

在标签的花括号内添加 `-` 会移除该侧标签周围的空白，包括换行符。请在 `-` 与标签的其余部分之间留一个空格，因为 `{{-3}}` 表示数字 -3：

```html
<ul>
    {{- range .Items}}
    <li>{{.}}</li>
    {{- end}}
</ul>
```

<a name="debugging-templates"></a>
## 调试模板

Laravel 会在应用启动时解析每个视图。无法解析的视图，或者调用了未定义函数的视图，会阻止应用启动，并在错误中指出文件名。

拼错的字段或视图名（例如 `{{.Titel}}`）可以正常解析，只在渲染到那一行时才失败。此时请求会收到 `500` 响应，错误信息会指出视图和行号。很少执行的分支中的错误（例如 `{{if .Refunded}}` 内部）可能很久才会暴露。要尽早发现它，请为每个视图编写一个[测试](/go/docs/views#testing-views)，渲染它的每个分支。

当视图没有显示你期望的内容时，请查看它拥有的数据。`dump` 会在 `<pre>` 元素内以 Go 语法渲染一个值，并把每个字段放在单独的一行。对于指针，`dump` 会显示它指向的值，因此可空列会显示为 `&"Pays by ACH"`，而 `{{dump user}}` 会显示已登录用户的字段：

```html
{{dump .Invoice.LineItems}}
```

```text
[]models.LineItem{
  models.LineItem{
    ID: 8,
    Description: "Design sprint",
    Notes: &"Workshop with the founders",
    Quantity: numeric.MustParse("1.50"),
  },
}
```

`dump` 只在[调试模式](/go/docs/errors#debug-mode)下渲染，因此你在视图中忘记删除的 `dump` 调用绝不会出现在生产环境中。
