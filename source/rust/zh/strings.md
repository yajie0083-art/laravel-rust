# 字符串

- [简介](#introduction)
- [可用的方法](#available-methods)
    - [大小写](#case)
    - [复数](#plurals)
    - [子串](#substrings)
    - [替换](#replacing)
    - [截短与换行](#shortening-and-wrapping)
    - [填充、掩码与清理](#padding-masking-and-cleaning)
    - [匹配](#matching)
- [随机字符串与标识符](#random-strings-and-identifiers)

<a name="introduction"></a>
## 简介

Laravel 通过 `Str` 扩展 trait 提供了一系列字符串操作辅助方法，它们可以直接用在每个 `&str` 和 `String` 上，用来完成生成 URL slug、格式化字段标签、截断预览等常见任务。由于 [prelude](/rust/docs/prelude) 导入了 `Str`，这些方法可以在你的应用中直接使用：

```rust
use laravel::prelude::*;

let slug = "My First Post".slug();                                       // my-first-post
let label = "first_name".headline();                                     // First Name
let table = "BlogPost".snake().plural();                                 // blog_posts
let preview = "Thanks for the detailed write-up on queues".limit(20);    // Thanks for the detai...
```

在没有导入 prelude 的文件中，请用 `use laravel::str::Str` 把该 trait 引入作用域。

所有长度、位置和宽度都基于 Unicode 字符而不是原始字节，因此 `"这是一段中文".take(2)` 返回 `"这是"`。切取部分输入的方法（如 `after` 和 `take`）返回借用的 `&str`，而转换文本的方法返回新的 `String`。

<a name="available-methods"></a>
## 可用的方法

下表列出了 `Str` trait 提供的方法，按类别分组。

<a name="case"></a>
### 大小写

用这些方法在命名约定之间转换标识符和标题：

| 方法 | 结果 |
| --- | --- |
| `"LaravelRustFramework".snake()` | `laravel_rust_framework` |
| `"LaravelRustFramework".kebab()` | `laravel-rust-framework` |
| `"laravel_rust_framework".studly()` | `LaravelRustFramework` |
| `"laravel_rust_framework".camel()` | `laravelRustFramework` |
| `"a nice title uses the correct case".title()` | `A Nice Title Uses The Correct Case` |
| `"EmailNotificationSent".headline()` | `Email Notification Sent` |
| `"taylor otwell".upper_first()` | `Taylor otwell` |
| `"Taylor".lower_first()` | `taylor` |
| `"laravelRust".split_upper()` | `["laravel", "Rust"]` |
| `"Hello World!".slug()` | `hello-world` |
| `"Hello World!".slug_with("_")` | `hello_world` |
| `"Ünïcödé".ascii()` | `Unicode` |

slug 会保留带重音的字母，因此 `"Café".slug()` 是 `café`。如果连重音也要去掉，请先调用 `ascii`。

<a name="plurals"></a>
### 复数

| 方法 | 结果 |
| --- | --- |
| `"photo".plural()` | `photos` |
| `"category".plural()` | `categories` |
| `"child".plural()` | `children` |
| `"BlogPost".plural()` | `BlogPosts` |
| `"blog_posts".singular()` | `blog_post` |
| `"people".singular()` | `person` |

`plural` 和 `singular` 使用英语规则。对于 `BlogPost` 这样的名称，它们会改变最后一个单词并保留其大小写。

<a name="substrings"></a>
### 子串

这些方法在搜索字符串、前缀、后缀或指定字符数处截取字符串：

| 方法 | 结果 |
| --- | --- |
| `"app/Http/Kernel".after("/")` | `Http/Kernel` |
| `"app/Http/Kernel".after_last("/")` | `Kernel` |
| `"app/Http/Kernel".before("/")` | `app` |
| `"app/Http/Kernel".before_last("/")` | `app/Http` |
| `"[a] and [b]".between("[", "]")` | `a] and [b` |
| `"[a] and [b]".between_first("[", "]")` | `a` |
| `"https://laravel.com".chop_start("https://")` | `laravel.com` |
| `"Photograph.rs".chop_end(".rs")` | `Photograph` |
| `"Build something amazing!".take(5)` | `Build` |

当字符串不包含搜索内容时，这些方法返回整个字符串。

<a name="replacing"></a>
### 替换

| 方法 | 结果 |
| --- | --- |
| `"this/string".start("/")` | `/this/string` |
| `"this/string".finish("/")` | `this/string/` |
| `"the fox the dog".replace_last("the", "a")` | `the fox a dog` |
| `"Hello World".replace_start("Hello", "Laravel")` | `Laravel World` |
| `"Hello World".replace_end("World", "Laravel")` | `Hello Laravel` |
| `"Tacos are great!".swap(&[("Tacos", "Burritos"), ("great", "fantastic")])` | `Burritos are fantastic!` |

`start` 和 `finish` 只在字符串还没有该前缀或后缀时添加，因此 `"/this/string".start("/")` 仍然是 `/this/string`。`replace_start` 和 `replace_end` 只在字符串以搜索内容开头或结尾时才替换文本。

要替换所有匹配项，请使用标准库的 `replace`。只替换第一个时，请使用 `replacen(search, replace, 1)`。

<a name="shortening-and-wrapping"></a>
### 截短与换行

在列表中显示长文章或长评论时，你会想要一个长度合适的预览。`limit` 按字符数截断，`words` 按单词数截断：

| 方法 | 结果 |
| --- | --- |
| `"The quick brown fox".limit(9)` | `The quick...` |
| `"The quick brown fox".limit_with(9, " →")` | `The quick →` |
| `"Perfectly balanced, as all things should be.".words(3)` | `Perfectly balanced, as...` |
| `"Perfectly balanced, as all things should be.".words_with(3, " >>>")` | `Perfectly balanced, as >>>` |
| `"This is my name".excerpt("my", 3)` | `Some("...is my na...")` |
| `"The quick brown fox".word_wrap(10)` | `The quick\nbrown fox` |
| `"Hello   world".word_count()` | `2` |

`limit` 和 `words` 只在确实截断时才添加结尾，并且结尾不计入长度限制。`excerpt` 返回包含该短语、两侧各最多 `radius` 个字符的片段；短语不存在时返回 `None`。

<a name="padding-masking-and-cleaning"></a>
### 填充、掩码与清理

| 方法 | 结果 |
| --- | --- |
| `"42".pad_start(5, '0')` | `00042` |
| `"James".pad_end(10, '-')` | `James-----` |
| `"James".pad_both(10, '_')` | `__James___` |
| `"taylor@example.com".mask('*', 3..)` | `tay***************` |
| `"4242424242424242".mask('*', ..12)` | `************4242` |
| `"  laravel    framework  ".squish()` | `laravel framework` |
| `"/docs//strings///methods".deduplicate('/')` | `/docs/strings/methods` |
| `"(555) 123-4567".digits()` | `5551234567` |

`mask` 接受一个字符位置范围，从字符串开头计数。要只显示 16 位卡号的最后四位，请掩码 `..12`。当字符串已经达到你传入的宽度时，填充方法会原样返回它。

<a name="matching"></a>
### 匹配

`resembles` 用一个模式检查字符串，其中 `*` 匹配任意字符（包括零个字符）。匹配区分大小写，且必须覆盖整个字符串，因此它很适合用一组模式检查路径：

```rust
"posts/1/edit".resembles("posts/*");   // true
"posts/1/edit".resembles("*/edit");    // true
"posts".resembles("posts/*");          // false
```

对于普通的子串、前缀或后缀，请使用标准库的 `contains`、`starts_with` 和 `ends_with`。更复杂的模式请使用 [`regex`](https://docs.rs/regex) crate。

<a name="random-strings-and-identifiers"></a>
## 随机字符串与标识符

在生成邀请链接、API 令牌或唯一标识符时，请使用 `laravel::str` 中的函数，它们从操作系统的加密安全随机数生成器取数：

```rust
use laravel::str::{self, Ulid, Uuid};

let token: String = str::random(40);         // 40 个字母和数字
let password: String = str::password(16);    // 字母、数字和符号
let id: Uuid = str::uuid();                  // 版本 4 UUID
let ordered: Uuid = str::uuid7();            // 版本 7 UUID，按时间排序
let ulid: Ulid = str::ulid();                // ULID，例如 01K7XRWX0E4CMFRGZ8F5T0XFJN
```

因为 `uuid7` 和 `ulid` 在开头嵌入了创建时间戳，所以它们按时间顺序排序，并能干净地追加到数据库 B-tree 索引中，因此作为主键比随机 `uuid` 值更合适。

`random` 和 `password` 返回 `String`，而 `uuid`、`uuid7` 和 `ulid` 返回有类型的 `Uuid` 和 `Ulid` 值（需要字符串表示时调用 `.to_string()`）。`Uuid` 和 `Ulid` 都可以直接用于模型、查询和路由参数。使用 `Uuid` 或 `Ulid` [主键](/rust/docs/models#primary-keys)的模型会在创建时自动生成 ID，因此只有需要在模型主键之外生成标识符时，才直接调用 `uuid7` 或 `ulid`。
