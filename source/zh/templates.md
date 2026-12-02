# 模板

- [简介](#introduction)
- [显示数据](#displaying-data)
    - [转义](#escaping)
    - [缺失数据](#missing-data)
    - [向脚本传递数据](#passing-data-to-scripts)
    - [原始块](#raw-blocks)
    - [注释](#comments)
- [表达式](#expressions)
    - [值、字段与元素](#values-fields-and-items)
    - [运算符](#operators)
- [控制结构](#control-structures)
    - [if 语句](#if-statements)
    - [检查值](#checking-values)
    - [循环](#loops)
    - [loop 变量](#the-loop-variable)
    - [设置变量](#setting-variables)
- [布局](#layouts)
    - [引入视图](#including-views)
- [使用宏定义组件](#components-with-macros)
    - [组件属性](#component-attributes)
- [Laravel 辅助函数](#laravels-helpers)
    - [使用 Vite 加载资源](#assets-with-vite)
    - [URL](#urls)
    - [head 元数据](#head-metadata)
    - [表单与 CSRF](#forms-and-csrf)
    - [验证错误与旧输入](#validation-errors-and-old-input)
    - [会话数据](#session-data)
- [过滤器](#filters)
    - [可用的过滤器](#available-filters)
    - [自定义过滤器与函数](#custom-filters-and-functions)
- [函数](#functions)
- [空白控制](#whitespace-control)
- [调试模板](#debugging-templates)

<a name="introduction"></a>
## 简介

Laravel 的[视图](/rust/docs/views)使用 [Jinja](https://jinja.palletsprojects.com) 模板语法，由 [MiniJinja](https://docs.rs/minijinja) 渲染。模板为你提供表达式、条件、循环、可复用的布局、过滤器和宏组件，让 HTML 保持整洁而富有表现力。

> [!NOTE]
> 想了解视图文件放在哪里、处理器如何向视图传递数据，请查看[视图指南](/rust/docs/views)。完整的模板语言参考请查看 [MiniJinja 的语法文档](https://docs.rs/minijinja/latest/minijinja/syntax/index.html)。

<a name="displaying-data"></a>
## 显示数据

要输出传给视图的数据，请把变量名放在双层花括号中。例如，如果处理器返回 `view("welcome", data! { name => "Samantha" })`，模板可以这样显示 `name`：

```html
<h1>Hello, {{ name }}</h1>
```

任何[表达式](#expressions)都可以放在花括号里，包括经过[过滤器](#filters)转换的值：

```html
Hello, {{ name|upper }}. You have {{ orders|length }} orders.
```

每个视图还可以访问 `app_name` 和 `app_url`，它们由 `APP_NAME` 和 `APP_URL` 填充。如果处理器自己传了 `app_name` 或 `app_url` 值，该值会覆盖默认值。

<a name="escaping"></a>
### 转义

用 `{{ ... }}` 输出的每个值都会自动进行 HTML 转义，因此包含 `<script>` 标签的用户输入会作为纯文本渲染，而不会执行。`None` 不输出任何内容，布尔值输出为 `true` 或 `false`（例如 `aria-expanded="{{ open }}"`）。

要输出受信任的 HTML 而不转义，请应用 `safe` 过滤器：

```html
<article>{{ post.body_html|safe }}</article>
```

> [!WARNING]
> 只对信任的 HTML 使用 `safe`，因为未转义的用户输入会把脚本注入你的页面。当处理器构造受信任的 HTML 时，更推荐用 [`with_html`](/rust/docs/views#passing-markup) 传递。

列表和映射会以调试表示形式输出，例如 `["a", "b"]`。要把列表格式化为可读文本，请用 `join` 过滤器连接：`{{ tags|join(", ") }}`。

<a name="missing-data"></a>
### 缺失数据

引用或遍历一个没有传给视图的变量会报错，而不是渲染空字符串。要检查变量是否已提供，请使用 `is defined`：

```html
{% if user is defined %}
    Hello, {{ user.name }}
{% else %}
    Hello, guest
{% endif %}
```

因为 `is defined` 会把 `None` 视为已定义，当值可能缺失也可能是 `None` 时，请写 `{% if user is defined and user is not none %}`。直接写 `{% if user %}` 也可以，不过空字符串、0 和空列表同样会被判断为 `false`。

要为缺失的变量提供回退值，请使用 `default` 过滤器：

```html
<title>{{ title|default(app_name) }}</title>
```

<a name="passing-data-to-scripts"></a>
### 向脚本传递数据

有时客户端 JavaScript 需要来自处理器的数据，例如图表的数值点。使用 `js` 过滤器在 `<script>` 标签和带引号的 HTML 属性（例如 Alpine 的 `x-data`）中安全地序列化值。属性一定要加引号：

```html
<div x-data="{ points: {{ points|js }} }"></div>

<script>
    const points = {{ points|js }};
</script>
```

> [!WARNING]
> 绝不要在双引号 HTML 属性里使用 `tojson`。由于 `tojson` 不转义双引号，用户数据可能突破属性边界。请使用 `js`，或者用单引号包裹 `tojson`，例如 `data-points='{{ points|tojson }}'`。

<a name="raw-blocks"></a>
### 原始块

有些前端库也使用 `{{ ... }}` 语法。要阻止 MiniJinja 解析这些标记，请用 `raw` 块包裹，让它原样输出：

```html
{% raw %}
    <div>Hello, {{ name }}.</div>
{% endraw %}
```

<a name="comments"></a>
### 注释

模板注释会被剥离，绝不会出现在渲染后的 HTML 中：

```html
{# This comment won't be in the page. #}
```

<a name="expressions"></a>
## 表达式

<a name="values-fields-and-items"></a>
### 值、字段与元素

字符串可以使用单引号或双引号，列表和映射使用类似 JSON 的语法：

```html
{{ "Hello" }} {{ 'world' }} {{ 42 }} {{ 3.14 }} {{ true }} {{ none }}

{% set colors = ["red", "green"] %}
{% set sizes = {"small": 12, "large": 18} %}
```

用点号访问字段，当键不是合法标识符时使用方括号语法。用索引访问列表元素（负数索引从末尾计数），用范围切片列表：

```html
{{ user.name }}
{{ user["first-name"] }}
{{ orders[0].number }}
{{ orders[-1].number }}
{{ items[1:3]|join(", ") }}
```

<a name="operators"></a>
### 运算符

| 运算符 | 含义 |
| --- | --- |
| `+` `-` `*` `/` `%` | 算术运算：`10 / 4` 是 `2.5`。 |
| `//` `**` | 向下取整除法与幂运算：`7 // 2` 是 `3`，`2 ** 3` 是 `8`。 |
| `==` `!=` `<` `<=` `>` `>=` | 比较。 |
| `and` `or` `not` | 布尔逻辑。 |
| `in` | 是否属于列表、字符串或映射：`"admin" in roles`。 |
| `~` | 字符串拼接：`"Order #" ~ order.id`。 |
| `x if condition else y` | 内联条件：`{{ "Active" if user.active else "Inactive" }}`。 |
| `x is test` | 一个[值测试](#checking-values)，例如 `count is odd`。 |
| `x\|filter` | 一个[过滤器](#filters)，例如 `name\|upper`。 |

<a name="control-structures"></a>
## 控制结构

<a name="if-statements"></a>
### if 语句

使用 `if`、`elif` 和 `else` 块按条件渲染标记：

```html
{% if orders|length == 1 %}
    You have one order.
{% elif orders %}
    You have {{ orders|length }} orders.
{% else %}
    You haven't ordered anything yet.
{% endif %}
```

用 `not` 取反条件，例如 `{% if not user.verified %}`。

<a name="checking-values"></a>
### 检查值

要在条件中测试一个值，例如检查数字是否为奇数，请写 `is`（或 `is not`）后跟测试名称：

```html
{% if user is defined %} ... {% endif %}
{% if loop.index is divisibleby(3) %}<hr>{% endif %}
{% if name is not none %} ... {% endif %}
```

完整列表请查看 [MiniJinja 的测试参考](https://docs.rs/minijinja/latest/minijinja/tests/index.html)。以下是最常用的测试：

| 测试 | 通过条件 |
| --- | --- |
| `defined`、`undefined` | 值已传给视图 / 未传给视图。 |
| `none` | 值是 `None`。 |
| `true`、`false`、`boolean` | 值是 `true`、`false` 或任一布尔值。 |
| `odd`、`even`、`divisibleby(n)` | 值是奇数、偶数或 `n` 的倍数。 |
| `number`、`integer`、`float`、`string` | 值具有该类型。 |
| `sequence`、`mapping`、`iterable` | 值是列表、映射或任何可迭代集合。 |
| `startingwith(text)`、`endingwith(text)` | 值是以给定文本开头或结尾的字符串。 |
| `in(list)` | 值出现在列表中（等价于 `in` 运算符）。 |
| `eq`、`ne`、`lt`、`le`、`gt`、`ge` | 像 `==`、`!=`、`<`、`<=`、`>`、`>=` 一样比较，在 `selectattr` 中很有用。 |
| `safe` | 值已被标记为受信任的 HTML。 |

<a name="loops"></a>
### 循环

使用 `for` 遍历列表。可选的 `else` 分支会在列表为空时渲染：

```html
<ul>
    {% for user in users %}
        <li>{{ user.name }}</li>
    {% else %}
        <li>No users.</li>
    {% endfor %}
</ul>
```

要同时遍历映射的键和值，请应用 `items` 过滤器：

```html
{% for name, score in scores|items %}
    {{ name }}: {{ score }}
{% endfor %}
```

你可以用 `if` 在循环中内联过滤，用 `{% continue %}` 跳过某次迭代，或用 `{% break %}` 提前结束：

```html
{% for user in users if user.active %}
    {% if loop.index > 10 %}{% break %}{% endif %}

    <li>{{ user.name }}</li>
{% endfor %}
```

<a name="the-loop-variable"></a>
### loop 变量

在任何 `for` 循环内部，`loop` 变量提供当前迭代的信息：

| 属性 | 说明 |
| --- | --- |
| `loop.index` | 当前迭代序号，从 1 开始。 |
| `loop.index0` | 当前索引，从 0 开始。 |
| `loop.revindex`、`loop.revindex0` | 剩余迭代次数，倒数到 1 或 0。 |
| `loop.first`、`loop.last` | 当前是否为第一次或最后一次迭代。 |
| `loop.length` | 循环中的元素总数。 |
| `loop.previtem`、`loop.nextitem` | 上一个和下一个元素（边界处未定义）。 |
| `loop.cycle(..)` | 在其参数之间循环，例如 `loop.cycle("odd", "even")`。 |
| `loop.changed(..)` | 其参数自上次迭代以来是否发生变化，常用于分组标题。 |

<a name="setting-variables"></a>
### 设置变量

使用 `set` 在模板中赋值局部变量：

```html
{% set total = orders|map(attribute="total")|sum %}
```

块形式会把渲染出的标记捕获到变量中：

```html
{% set greeting %}Welcome back, {{ user.name }}!{% endset %}
```

使用 `with` 把变量限定在单个块内：

```html
{% with heading = "Users", count = users|length %}
    <h2>{{ heading }} ({{ count }})</h2>
{% endwith %}
```

在循环内赋值的变量不会跨迭代保留。要在循环迭代之间累积值，请把它存到 `namespace` 上：

```html
{% set totals = namespace(paid=0) %}

{% for order in orders if order.paid %}
    {% set totals.paid = totals.paid + order.total %}
{% endfor %}

Paid: {{ totals.paid }}
```

<a name="layouts"></a>
## 布局

应用中的大多数页面共享相同的外层结构，例如页头、导航栏和页脚。在布局模板中定义一次该共享结构，并用 `block` 标签标记可替换的区域：

```html
<!-- resources/views/layouts/app.html -->

<!DOCTYPE html>
<html lang="en">
    <head>
        <meta charset="utf-8">
        <title>{% block title %}{% endblock %} - {{ app_name }}</title>
        {{ vite("resources/css/app.css") }}
    </head>
    <body>
        {% block sidebar %}
            <nav><a href="/users">Users</a></nav>
        {% endblock %}

        {% block content %}{% endblock %}
    </body>
</html>
```

子视图通过 `extends` 扩展布局，并覆盖自己需要的块：

```html
<!-- resources/views/users/index.html -->

{% extends "layouts.app" %}

{% block title %}Users{% endblock %}

{% block content %}
    <ul>
        {% for user in users %}
            <li>{{ user.name }}</li>
        {% endfor %}
    </ul>
{% endblock %}
```

子视图没有覆盖的块会保留布局的默认内容（例如上面的 `sidebar`）。要保留布局的内容并向其追加，请在子块中调用 `{{ super() }}`：

```html
{% block sidebar %}
    {{ super() }}

    <p>Filter users by role.</p>
{% endblock %}
```

布局可以扩展其他布局，任何命名块也可以作为[片段](/rust/docs/views#rendering-fragments)单独渲染。

<a name="including-views"></a>
### 引入视图

要在另一个模板中嵌入模板，请使用 `include`。被引入的模板会继承当前模板的所有变量：

```html
{% include "partials.nav" %}
```

要向被引入的视图传递额外的局部变量，请用 `with` 包裹它：

```html
{% with heading = "Users" %}
    {% include "partials.header" %}
{% endwith %}
```

如果文件不存在，想静默跳过引入，请添加 `ignore missing`，例如 `{% include "partials.promo" ignore missing %}`。

<a name="components-with-macros"></a>
## 使用宏定义组件

当你在许多页面中重复使用按钮、卡片等小型 UI 元素时，可以把它们定义为宏。宏就像返回标记的函数，接受位置参数或带可选默认值的关键字参数，并且可以放在共享模板中：

```html
<!-- resources/views/components.html -->

{% macro button(label, type="button", variant="primary") %}
    <button type="{{ type }}" class="button button-{{ variant }}">{{ label }}</button>
{% endmacro %}

{% macro card(title) %}
    <section class="card">
        <h2>{{ title }}</h2>
        {{ caller() }}
    </section>
{% endmacro %}
```

在需要它们的任何模板中导入宏：

```html
{% import "components" as ui %}

{{ ui.button("Save", type="submit") }}

{% call ui.card("Orders") %}
    <p>{{ orders|length }} this week</p>
{% endcall %}
```

`call` 块把内部标记传给宏，宏在 `{{ caller() }}` 出现的位置渲染它。要按名称导入特定宏而不使用命名空间，请使用 `{% from "components" import button, card %}`。

<a name="component-attributes"></a>
### 组件属性

可复用的组件通常需要接受任意 HTML 属性，例如额外的类或 `data-*` 属性。把它们作为 `attrs={}` 映射接收，并用 `attributes(..)` 渲染。

调用 `merge` 可以为组件设置默认属性：`class` 和 `style` 的值会与调用方传入的值合并，而调用方提供的其他属性会覆盖对应的默认值：

```html
<!-- resources/views/components/button.html -->

{% macro button(variant="primary", attrs={}) -%}
    <button {{ attributes(attrs).merge(
        type="button",
        class=[
            "btn",
            {"btn-primary": variant == "primary", "btn-ghost": variant == "ghost"}
        ]
    ) }}>
        {{ caller() }}
    </button>
{%- endmacro %}
```

```html
{% from "components.button" import button %}

{% call button(variant="ghost", attrs={
    "class": "mr-2",
    "type": "submit",
    "data-order": order.id,
    "disabled": not order.can_ship,
}) %}
    Ship order
{% endcall %}
```

```html
<button type="submit" class="btn btn-ghost mr-2" data-order="42" disabled>
    Ship order
</button>
```

`attributes` 会自动转义字符串和数字。布尔值 `true` 渲染为裸属性（例如 `disabled`），而 `false`、`none` 或缺失的值会省略该属性。`class` 接受列表和条件映射，例如 `["btn", {"active": is_active}]`。

对于名称不是合法标识符的默认属性（例如 `aria-label`），请把映射作为 `merge` 的第一个参数：`.merge({"aria-label": label}, class="icon")`。属性对象还提供以下方法：

| 方法 | 说明 |
| --- | --- |
| `only(..)`、`except(..)` | 只保留指定属性，或排除它们：`attributes(attrs).except("id")`。 |
| `has(name)` | 返回属性是否存在。 |
| `get(name)` | 返回属性的值，不存在时返回 `none`。 |

包装另一个组件的组件可以合并自己的默认值并转发属性：

```html
{% macro icon_button(icon, attrs={}) -%}
    {% call button(attrs=attributes(attrs).merge({"aria-label": icon}, class="icon-button")) %}
        <i class="icon-{{ icon }}"></i>
    {% endcall %}
{%- endmacro %}
```

<a name="laravels-helpers"></a>
## Laravel 辅助函数

每个模板都包含 Laravel 内置的辅助函数，用于加载资源、生成 URL、渲染 head 元数据、保护表单以及读取会话数据。

<a name="assets-with-vite"></a>
### 使用 Vite 加载资源

`vite` 函数为 [Vite](https://vite.dev) 入口点渲染脚本和样式表标签。`npm run dev` 运行期间，这些标签指向 Vite 开发服务器以支持热重载；否则它们指向 `npm run build` 生成的生产构建：

```html
<head>
    {{ vite("resources/css/app.css") }}
</head>
```

每个入口点都必须列在 `vite.config.ts` 的 `input` 中。新建应用会列出 `resources/js/app.tsx`（它为 Inertia 页面引入 `resources/css/app.css`），因此如果你在服务端渲染的布局中直接加载 `resources/css/app.css`，请把它加入 `input`。对于 React 入口点，请在 `{{ vite(...) }}` 之前包含 `{{ vite_react_refresh() }}`。

当 Vite 的开发服务器以调试模式运行时，你的 Rust 应用带着新代码重启后，浏览器也会自动重新加载。

<a name="content-security-policy-nonces"></a>
#### 内容安全策略 nonce

严格的 `Content-Security-Policy` 响应头会阻止不带每请求 nonce 的内联脚本和外部脚本。要为每个请求生成 nonce，请编写一个[中间件](/rust/docs/middleware)，它创建随机令牌，用 `view::use_csp_nonce` 注册，并在响应的 `Content-Security-Policy` 响应头中允许同一个 nonce：

```rust
use laravel::http::{Next, Request, Response, middleware};
use laravel::view;

#[middleware]
pub async fn csp_headers(request: Request, next: Next) -> Response {
    let nonce = laravel::str::random(32);

    view::use_csp_nonce(&nonce);

    let response = next.run(request).await;

    response.with_header(
        "content-security-policy",
        format!("script-src 'nonce-{nonce}' 'strict-dynamic'; style-src 'nonce-{nonce}'"),
    )
}
```

设置之后，`vite(...)` 和 `vite_react_refresh()` 输出的每个 `<script>` 和 `<link>` 标签都会包含 `nonce="..."`。对于模板中的内联脚本，例如在页面绘制前应用访问者的主题，请调用 `csp_nonce()`：

```html
<script nonce="{{ csp_nonce() }}">
    // Runs only when the nonce matches the response header...
</script>
```

在处理器或中间件中，`view::csp_nonce()` 以 `Option<String>` 返回同一个 nonce。

<a name="subresource-integrity"></a>
#### 子资源完整性

[Subresource Integrity](https://developer.mozilla.org/en-US/docs/Web/Security/Subresource_Integrity)（子资源完整性）让浏览器验证每个脚本和样式表与构建产出的文件完全一致。Vite 的默认 manifest 不包含完整性哈希，因此请安装 `vite-plugin-manifest-sri` 来包含它们：

```shell
npm install --save-dev vite-plugin-manifest-sri
```

把插件添加到 `vite.config.ts`：

```ts
import manifestSRI from 'vite-plugin-manifest-sri';

export default defineConfig({
    plugins: [
        // ...
        manifestSRI(),
    ],
});
```

下一次 `npm run build` 之后，`vite(...)` 输出的每个标签都会带上对应文件的 `integrity` 属性，例如 `<script type="module" src="/build/assets/app-4f2a.js" integrity="sha384-..."></script>`。Vite 开发服务器运行期间，Laravel 会省略 `integrity`，因为文件会随着你的保存而变化。

<a name="urls"></a>
### URL

`url` 函数为应用中的路径生成绝对 URL：

```html
<a href="{{ url("/about") }}">About us</a>
```

`route` 函数根据处理器的路径（即 `route:list` 打印的名称）为你的某个路由生成 URL。末尾的片段就足够了，例如 `app::http::handlers::posts::show` 可以用 `posts::show`：

```html
<a href="{{ route("posts::show", post) }}">{{ post.title }}</a>
```

位置参数按顺序填充路由的 `{placeholders}`，与 [`laravel::url::route`](/rust/docs/urls#route-parameters) 一致。传入映射或模型时，占位符会用它的 `id` 填充，或使用占位符中指定的列（例如 `{post:slug}` 用 `slug`）。关键字参数按名称填充占位符，或追加到查询字符串：

```html
{{ route("posts::index") }}                  {# http://localhost/posts #}
{{ route("posts::show", post) }}             {# http://localhost/posts/1 #}
{{ route("comments::show", post, comment) }} {# http://localhost/posts/1/comments/2 #}
{{ route("posts::index", page=2) }}          {# http://localhost/posts?page=2 #}
```

如果有多个处理器的路径与你提供的一致，渲染会失败，并在错误中列出所有匹配项，方便你补上更多模块路径。

要链接到[扩展包](/rust/docs/packages#assets)提供的资源，请调用 `vendor_asset`，例如 `{{ vendor_asset("inspire", "inspire.css") }}`。

> [!WARNING]
> 由于模板字符串不经过 Rust 编译器检查，重命名处理器或模块会破坏任何引用它的模板。请编写渲染视图的 HTTP 测试，尽早发现失效的路由名称。

<a name="head-metadata"></a>
### head 元数据

`head` 函数渲染页面的标题、描述、规范链接和其他 [head 元数据](/rust/docs/head)：

```html
<head>
    <meta charset="utf-8">
    {{ head() }}
</head>
```

处理器在返回视图之前用 `head::merge` 自定义页面的元数据。

<a name="forms-and-csrf"></a>
### 表单与 CSRF

提交到 `web` 组路由的表单必须包含会话的 [CSRF 令牌](/rust/docs/csrf)。在表单中调用 `csrf_field()` 渲染隐藏的 `_token` 输入：

```html
<form method="POST" action="/profile">
    {{ csrf_field() }}

    <!-- ... -->
</form>
```

调用 `csrf_token()` 可以输出原始 CSRF 令牌字符串，供发送 `X-CSRF-TOKEN` 请求头的 JavaScript 客户端使用。想进一步了解如何从 JavaScript 发送 CSRF 令牌，请查看 CSRF 防护指南中 [JavaScript 与 Inertia](/rust/docs/csrf#javascript-and-inertia) 一节。

由于 HTML 表单只支持 `GET` 和 `POST`，对于 `PUT`、`PATCH` 和 `DELETE` 路由，请使用[表单方法伪造](/rust/docs/routing#form-method-spoofing)添加隐藏的 `_method` 字段：

```html
<form method="POST" action="{{ route("posts::destroy", post) }}">
    {{ csrf_field() }}
    <input type="hidden" name="_method" value="DELETE">

    <button type="submit">Delete post</button>
</form>
```

<a name="validation-errors-and-old-input"></a>
### 验证错误与旧输入

当表单未通过[验证](/rust/docs/validation#validating-in-a-handler)时，Laravel 会重定向回来，并让视图可以访问验证错误和旧输入。调用 `error(..)` 显示字段的第一条错误消息（字段没有错误时它不返回任何内容，因此也可以用在 `if` 判断中），调用 `old(..)` 重新填充用户输入的内容（回退到第二个参数）：

```html
<input
    name="email"
    value="{{ old("email", user.email) }}"
    class="{{ "invalid" if error("email") }}"
>

{% if error("email") %}
    <p class="error">{{ error("email") }}</p>
{% endif %}
```

嵌套字段使用「点」语法，例如 `error("address.city")` 和 `old("address.city")`。`old` 永远不会返回密码字段。

每个视图还会收到一个 `errors` 映射，包含每个字段的所有消息。可以用它显示错误汇总（`{% if errors %}`），或列出某个字段的所有错误（`{% for message in errors.email %}`）。在[包含多个表单的页面](/rust/docs/validation#pages-with-several-forms)上，传入表单名称来读取对应的错误：`error("email", form="login")`。

<a name="session-data"></a>
### 会话数据

`session` 函数从[会话](/rust/docs/session)中读取键，例如闪现的状态横幅，键不存在时返回 `none`：

```html
{% if session("status") %}
    <div class="alert">{{ session("status") }}</div>
{% endif %}
```

`csrf_token()`、`csrf_field()` 和 `session(..)` 需要会话，只在为 `web` 组路由渲染的视图中可用。

<a name="filters"></a>
## 过滤器

过滤器使用 `|` 运算符转换值。它们接受可选参数，并从左到右链式调用：

```html
{{ name|title }}
{{ tags|join(", ") }}
{{ users|selectattr("active")|map(attribute="email")|join(", ") }}
```

<a name="available-filters"></a>
### 可用的过滤器

以下是你会最常使用的过滤器。完整列表请查看 [MiniJinja 的过滤器参考](https://docs.rs/minijinja/latest/minijinja/filters/index.html)。

| 字符串 | 说明 |
| --- | --- |
| `upper`、`lower` | 把文本转换为大写或小写。 |
| `title`、`capitalize` | 将每个单词或仅第一个单词首字母大写。 |
| `trim` | 去掉两端的空白。 |
| `replace(from, to)` | 替换文本的出现处。 |
| `split(separator)`、`lines` | 按分隔符或按行把字符串拆分为列表。 |
| `format(..)` | 填充 `%s` 占位符：`"%s of %s"\|format(page, pages)`。 |
| `urlencode` | 对文本进行百分号编码，用于 URL 查询字符串。 |

| 列表 | 说明 |
| --- | --- |
| `length`、`count` | 返回元素数量（对字符串和映射同样有效）。 |
| `join(separator)` | 把元素连接成单个字符串。 |
| `first`、`last` | 返回第一个或最后一个元素。 |
| `min`、`max`、`sum` | 返回最小值、最大值或总和。 |
| `sort`、`reverse`、`unique` | 排序、反转或去重（`sort(attribute="name")` 按字段排序）。 |
| `map(attribute=..)` | 从每个元素提取字段（`users\|map(attribute="email")`），或应用过滤器（`map("upper")`）。 |
| `select(test)`、`reject(test)` | 保留或丢弃匹配测试的元素：`numbers\|select("odd")`。 |
| `selectattr(field)`、`rejectattr(field)` | 保留或丢弃字段为真或通过测试的元素：`users\|selectattr("role", "eq", "admin")`。 |
| `groupby(field)` | 按字段分组，生成带有 `grouper` 和 `list` 的对象。 |
| `batch(size)`、`slice(count)` | 把列表拆成固定大小的行，或指定数量的列。 |

| 数字 | 说明 |
| --- | --- |
| `round(precision)` | 四舍五入到指定小数位：`price\|round(2)`。 |
| `abs` | 返回绝对值。 |
| `int`、`float` | 转换为整数或浮点数。 |

| 日期 | 说明 |
| --- | --- |
| `date(format)` | 使用 [strftime 语法](https://docs.rs/jiff/latest/jiff/fmt/strtime/) 按 UTC 格式化日期：`created_at\|date` 渲染为 `October 5, 2026`，`created_at\|date("%b %-d, %H:%M")` 渲染为 `Oct 5, 14:30`。传入 `tz="America/Chicago"` 可使用其他时区。 |
| `for_humans` | 格式化相对时间，例如 `3 minutes ago` 或 `in 2 hours`，以 [`laravel::now()`](/rust/docs/time#the-current-time) 为基准。 |
| `compact_for_humans` | 缩写相对时间的单位：`{{ post.created_at\|compact_for_humans }}` 渲染为 `3m ago` 而不是 `3 minutes ago`。 |

这些过滤器接受模型序列化出的 ISO 日期和时间戳字符串，例如 `2026-10-05T14:30:00Z` 和 `2026-10-05`。

| 映射 | 说明 |
| --- | --- |
| `items` | 返回键值对，用于在循环中迭代。 |
| `dictsort` | 返回按键排序的键值对。 |

| 其他 | 说明 |
| --- | --- |
| `default(value)`、`d(value)` | 变量未定义时返回回退值。 |
| `safe` | 把值标记为受信任的 HTML，使其不被转义。 |
| `escape`、`e` | 立即转义值。 |
| `js` | 为[脚本和带引号的属性](#passing-data-to-scripts)安全地编码值。 |
| `tojson` | 把值序列化为 JSON。 |
| `pprint` | 为调试美化打印值。 |

<a name="custom-filters-and-functions"></a>
### 自定义过滤器与函数

当内置过滤器不能满足需求时，可以在 `src/app.rs` 的 `with_views` 中用 `views.minijinja(...)` 注册自己的过滤器。每个过滤器或函数都是普通的 Rust 函数或闭包：

```rust
use laravel::prelude::*;

Application::configure()
    .with_views(|views, _| {
        views.minijinja(|environment| {
            environment.add_filter("money", |cents: i64| {
                format!("${}.{:02}", cents / 100, cents % 100)
            });

            environment.add_function("year", || laravel::now().year());
        });
    })
```

```html
{{ order.total|money }} &copy; {{ year() }}
```

扩展包可以在其[服务提供者](/rust/docs/packages#service-providers)的 `register` 方法中调用 `app.views().minijinja(...)` 注册自定义过滤器和函数。Laravel 在 `laravel::view::minijinja` 重新导出了 MiniJinja，供 `Value` 等类型使用，[`minijinja-contrib`](https://docs.rs/minijinja-contrib) crate 则提供 `truncate`、`wordcount` 等额外过滤器。

<a name="functions"></a>
## 函数

除了 [Laravel 辅助函数](#laravels-helpers)和用于[功能开关](/rust/docs/feature-flags#sharing-features-with-pages)的 `feature(..)`，MiniJinja 还提供以下内置函数：

| 函数 | 说明 |
| --- | --- |
| `range(stop)`、`range(start, stop, step)` | 生成数字序列：`{% for i in range(1, 6) %}`。 |
| `dict(..)` | 从关键字参数构建映射：`dict(size="large", color="red")`。 |
| `namespace(..)` | 创建可变对象，用于[在循环内更新值](#setting-variables)。 |
| `debug()` | 输出作用域内的所有变量，用于[调试模板](#debugging-templates)。 |

<a name="whitespace-control"></a>
## 空白控制

在标签分隔符内添加 `-` 会去掉该侧周围的空白（包括换行）：

```html
<ul>
    {%- for item in items %}
    <li>{{ item }}</li>
    {%- endfor %}
</ul>
```

<a name="debugging-templates"></a>
## 调试模板

渲染失败的模板（例如引用了拼错的变量）会产生服务器错误。在[调试模式](/rust/docs/errors#debug-mode)下，错误页面会高亮模板的文件、行号和周围的源码。

要检查模板中当前可用的所有变量，请输出 `debug()`：

```html
<pre>{{ debug() }}</pre>
```
