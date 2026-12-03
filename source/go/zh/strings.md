# 字符串与数字

- [简介](#introduction)
- [可用的函数](#available-functions)
    - [大小写](#case)
    - [复数](#plurals)
    - [子串](#substrings)
    - [替换](#replacing)
    - [截短与换行](#shortening-and-wrapping)
    - [填充、掩码与清理](#padding-masking-and-cleaning)
    - [匹配](#matching)
- [随机字符串与标识符](#random-strings-and-identifiers)
- [数字](#numbers)
    - [金额](#money)

<a name="introduction"></a>
## 简介

Laravel 在 `str` 包中提供了一系列字符串辅助函数，用于生成 URL slug、格式化字段标签、截断预览等常见任务。它的配套 `number` 包则负责格式化计数、文件大小和金额，以便人们阅读。它们都是普通函数，因此你可以在应用的任何位置调用，例如在处理器、邮件和命令中：

```go
import (
	"go.laravel.com/number"
	"go.laravel.com/str"
)

slug := str.Slug("My First Post")                                      // my-first-post
label := str.Headline("first_name")                                    // First Name
table := str.Plural(str.Snake("BlogPost"))                             // blog_posts
preview := str.Limit("Thanks for the detailed write-up on queues", 20) // Thanks for the detai...
views := number.Abbreviate(1_250_000)                                  // 1.3M
```

所有长度、位置和宽度都按 Unicode 字符计数，而不是字节，因此 `str.Take("这是一段中文", 2)` 返回 `"这是"`。

每个视图已经可以调用一些格式化函数，例如 `title` 和 `round`。要在视图中使用本页的其它函数，例如 `str.Limit` 或 `number.Cents`，请参阅模板指南中关于[自己的函数](/go/docs/templates#functions-of-your-own)的一节。

<a name="available-functions"></a>
## 可用的函数

下面的表格列出了 `str` 包中的函数，按类别分组。

<a name="case"></a>
### 大小写

用这些函数在命名约定之间转换标识符和标题：

| 函数 | 结果 |
| --- | --- |
| `str.Snake("BlogPost")` | `blog_post` |
| `str.Snake("UserID")` | `user_id` |
| `str.Kebab("BlogPost")` | `blog-post` |
| `str.Studly("blog_post")` | `BlogPost` |
| `str.Camel("blog_post")` | `blogPost` |
| `str.Title("a nice title uses the correct case")` | `A Nice Title Uses The Correct Case` |
| `str.Headline("EmailNotificationSent")` | `Email Notification Sent` |
| `str.UpperFirst("taylor otwell")` | `Taylor otwell` |
| `str.LowerFirst("Taylor")` | `taylor` |
| `str.SplitUpper("laravelFramework")` | `["laravel" "Framework"]` |
| `str.Slug("Hello World!")` | `hello-world` |
| `str.SlugWith("Hello World!", "_")` | `hello_world` |
| `str.ASCII("Ünïcödé")` | `Unicode` |

连续的大写字母会作为一个单词保留，因此 `UserID` 这样的 Go 字段会变成 `user_id`。slug 会保留带重音的字母，因此 `str.Slug("Café")` 的结果是 `café`。如果连重音也要去掉，请先调用 `str.ASCII`，例如 `str.Slug(str.ASCII("Café"))`。

要大写或小写，请使用标准库的 `strings.ToUpper` 和 `strings.ToLower`。

<a name="plurals"></a>
### 复数

| 函数 | 结果 |
| --- | --- |
| `str.Plural("photo")` | `photos` |
| `str.Plural("category")` | `categories` |
| `str.Plural("child")` | `children` |
| `str.Plural("BlogPost")` | `BlogPosts` |
| `str.Singular("blog_posts")` | `blog_post` |
| `str.Singular("people")` | `person` |

`str.Plural` 和 `str.Singular` 使用英语规则。对于 `BlogPost` 这样的名称，它们会改变最后一个单词并保留其大小写。

当你需要显示某类事物的数量时，例如一篇文章的评论数，可以把计数传给 `str.Plural`。计数为 1 时它返回单词原形，其它计数返回复数形式，因此你不需要为单数写 `if`：

```go
// 1 条评论，或 3 条评论
summary := fmt.Sprintf("%d %s", len(comments), str.Plural("comment", len(comments)))
```

<a name="substrings"></a>
### 子串

这些函数在搜索字符串或指定字符数处截取字符串：

| 函数 | 结果 |
| --- | --- |
| `str.After("app/Http/Kernel", "/")` | `Http/Kernel` |
| `str.AfterLast("app/Http/Kernel", "/")` | `Kernel` |
| `str.Before("app/Http/Kernel", "/")` | `app` |
| `str.BeforeLast("app/Http/Kernel", "/")` | `app/Http` |
| `str.Between("[a] and [b]", "[", "]")` | `a] and [b` |
| `str.BetweenFirst("[a] and [b]", "[", "]")` | `a` |
| `str.Take("Build something amazing!", 5)` | `Build` |

当字符串不包含搜索内容时，这些函数返回整个字符串。如果你的代码需要知道搜索内容是否存在，例如从付款备注中读取发票号时，请使用标准库的 `strings.Cut`，它还会报告是否找到了搜索内容。

要一次性移除前缀或后缀，例如 URL 的 `https://`，请使用 `strings.TrimPrefix` 和 `strings.TrimSuffix`。

<a name="replacing"></a>
### 替换

| 函数 | 结果 |
| --- | --- |
| `str.Start("this/string", "/")` | `/this/string` |
| `str.Finish("this/string", "/")` | `this/string/` |
| `str.ReplaceLast("the fox the dog", "the", "a")` | `the fox a dog` |
| `str.ReplaceStart("Hello World", "Hello", "Laravel")` | `Laravel World` |
| `str.ReplaceEnd("Hello World", "World", "Laravel")` | `Hello Laravel` |
| `str.Swap("Tacos are great!", map[string]string{"Tacos": "Burritos", "great": "fantastic"})` | `Burritos are fantastic!` |

`str.Start` 和 `str.Finish` 确保字符串以恰好一个前缀或后缀开头或结尾，因此 `str.Start("//this/string", "/")` 的结果同样是 `/this/string`。`str.ReplaceStart` 和 `str.ReplaceEnd` 只在字符串以搜索内容开头或结尾时才替换文本。`str.Swap` 在一次遍历中替换映射中的每个键，因此替换结果不会被再次替换。

要替换所有匹配项，请使用标准库的 `strings.ReplaceAll`。只替换第一个时，请使用 `strings.Replace(s, search, replace, 1)`。

<a name="shortening-and-wrapping"></a>
### 截短与换行

当你在列表中展示一篇长文章或长评论时，你会希望预览的长度合适。`str.Limit` 按字符数截断，`str.Words` 按单词数截断：

| 函数 | 结果 |
| --- | --- |
| `str.Limit("The quick brown fox", 9)` | `The quick...` |
| `str.LimitWith("The quick brown fox", 9, " →")` | `The quick →` |
| `str.Words("Perfectly balanced, as all things should be.", 3)` | `Perfectly balanced, as...` |
| `str.WordsWith("Perfectly balanced, as all things should be.", 3, " >>>")` | `Perfectly balanced, as >>>` |
| `str.Excerpt("This is my name", "my", 3)` | `"...is my na..."`, `true` |
| `str.WordWrap("The quick brown fox", 10)` | `The quick\nbrown fox` |
| `str.WordCount("Hello   world")` | `2` |

`str.Limit` 和 `str.Words` 只在确实截断时才添加结尾，并且结尾不计入限制长度。`str.Excerpt` 返回短语的第一个匹配项（忽略大小写），两侧各保留最多指定数量的字符。短语不存在时它报告 `false`，因此搜索结果页面可以回退到预览：

```go
excerpt, ok := str.Excerpt(post.Body, query, 40)
if !ok {
	excerpt = str.Limit(post.Body, 80)
}
```

<a name="padding-masking-and-cleaning"></a>
### 填充、掩码与清理

| 函数 | 结果 |
| --- | --- |
| `str.PadStart("42", 5, '0')` | `00042` |
| `str.PadEnd("James", 10, '-')` | `James-----` |
| `str.PadBoth("James", 10, '_')` | `__James___` |
| `str.Mask("taylor@example.com", '*', 3)` | `tay***************` |
| `str.Mask("4242424242424242", '*', 0, -4)` | `************4242` |
| `str.Squish("  laravel    framework  ")` | `laravel framework` |
| `str.Deduplicate("/docs//strings///methods", '/')` | `/docs/strings/methods` |
| `str.Digits("(555) 123-4567")` | `5551234567` |

`str.Mask` 从某个字符位置一直掩码到字符串末尾。你也可以传入长度，负的长度会在末尾保留相应数量的字符不掩码，因此要只显示卡号的最后四位，请从 `0` 开始掩码并传入长度 `-4`。负的位置从末尾往前计数。当字符串已经达到你传入的宽度时，填充函数会原样返回它。

<a name="matching"></a>
### 匹配

`str.Resembles` 用一个模式检查字符串，其中 `*` 匹配任意字符（包括零个字符）。匹配区分大小写，且必须覆盖整个字符串，因此它很适合用一组模式检查路径：

```go
str.Resembles("posts/1/edit", "posts/*") // true
str.Resembles("posts/1/edit", "*/edit")  // true
str.Resembles("posts", "posts/*")        // false
```

对于普通的子串、前缀或后缀，请使用标准库的 `strings.Contains`、`strings.HasPrefix` 和 `strings.HasSuffix`。更复杂的模式请使用标准库的 [`regexp`](https://pkg.go.dev/regexp) 包。

<a name="random-strings-and-identifiers"></a>
## 随机字符串与标识符

在生成邀请链接、API 令牌或唯一标识符时，请使用 `str` 包中的函数，它们从操作系统的加密安全随机数生成器 `crypto/rand` 取数：

```go
token := str.Random(40)      // 40 个字母和数字
password := str.Password(16) // 字母、数字和符号
id := str.UUID()             // 版本 4 UUID
ordered := str.UUID7()       // 版本 7 UUID，按时间排序
ulid := str.ULID()           // ULID，例如 01ARZ3NDEKTSV4RRFFQ69G5FAV
```

因为 `str.UUID7` 和 `str.ULID` 在开头嵌入了创建时间戳，所以它们按时间顺序排序，并能干净地追加到数据库索引中，因此作为主键比随机的 `str.UUID` 值更合适。`uuid` 列请选择 `str.UUID7`，26 个字符的较短键请选择 `str.ULID`。

这些函数都返回 `string`。使用字符串[主键](/go/docs/models#primary-keys)的模型不会自行生成 ID，因此请在创建模型之前设置 ID：

```go
post := models.Post{ID: str.UUID7(), Title: "My first post"}
if err := model.Create(r, &post); err != nil {
	return web.Fail(err)
}
```

<a name="numbers"></a>
## 数字

当你要显示计数、文件大小或排名时，你会希望它按照人们习惯的方式格式化，例如 `1,234,567` 而不是 `1234567`。`number` 包负责处理这些，它的每个函数都接受任意整数或浮点类型，因此你可以直接传入模型的 `int64` 计数或 `float64` 平均值，无需转换：

| 函数 | 结果 |
| --- | --- |
| `number.Format(1234567)` | `1,234,567` |
| `number.Format(1234.567, 2)` | `1,234.57` |
| `number.Abbreviate(1_250_000)` | `1.3M` |
| `number.FileSize(1536)` | `1.5 KB` |
| `number.Percentage(87.25, 1)` | `87.3%` |
| `number.Ordinal(22)` | `22nd` |

一半会向远离零的方向舍入，因此 `number.Format(1234.5)` 的结果是 `1,235`。每个函数都使用英文格式，即在千位之间加逗号，在小数点前加句点。

<a name="money"></a>
### 金额

金额需要精确的数值，这样总额永远不会沾上浮点误差。应用会把金额存储为整数分，或在 `decimal` 列中存储为 [`numeric.Decimal`](/go/docs/database#dates-times-and-decimals)。`number.Cents` 显示以分为单位存储的金额，`number.Currency` 显示以完整单位表示的金额：

```go
number.Cents(199950, "USD")    // $1,999.50
number.Currency(19.5, "EUR")   // €19.50
number.Currency(1999.5, "CHF") // 1,999.50 CHF
```

`USD`、`EUR`、`GBP`、`JPY`、`CAD` 和 `AUD` 会把符号显示在金额前面。其它货币则把代码显示在后面。没有辅币单位的货币，例如日元和韩元，不显示小数，并且由于它们的金额以完整单位存储，`number.Cents` 不会对它们做除法：

```go
number.Currency(1999, "JPY") // ¥1,999
number.Cents(1999, "JPY")    // ¥1,999
```

要显示 `numeric.Decimal`，请先把它舍入到该货币的小数位数（这一步是精确的），再以 `float64` 传入：

```go
number.Currency(invoice.Total.Round(2).Float64(), "USD") // $1,883.55
```

> [!WARNING]
> 在转换之前先舍入 `numeric.Decimal`。`float64` 无法精确表示每一个半美分，因此未舍入的 `1.005` 会显示为 `$1.00` 而不是 `$1.01`。
