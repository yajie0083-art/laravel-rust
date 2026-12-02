# Head 元数据

- [简介](#introduction)
- [渲染 head](#rendering-the-head)
    - [在视图中](#in-views)
    - [在 Inertia 页面中](#in-inertia-pages)
- [设置默认值](#setting-defaults)
    - [标题](#titles)
    - [错误页面](#error-pages)
- [为路由设置元数据](#metadata-for-routes)
- [为页面设置元数据](#metadata-for-a-page)
    - [各层如何合并](#how-layers-combine)
- [Open Graph 与 Twitter](#open-graph-and-twitter)
- [图标、提示与其他标签](#icons-hints-and-other-tags)
- [结构化数据](#structured-data)
- [测试 head](#testing-the-head)

<a name="introduction"></a>
## 简介

当有人在搜索结果中发现你的某个产品，或在聊天中分享链接时，标题、描述和预览图都来自文档的 `<head>`。由于搜索爬虫和链接预览会在任何 JavaScript 执行之前读取初始 HTML 响应，这些标签必须在服务器端渲染。`laravel::head` 为[视图](/rust/docs/views)和 [Inertia](/rust/docs/inertia) 页面在服务器端构建文档 head 元数据。

你用 `Head` 值描述元数据。应用设置全局默认值，路由可以添加静态元数据，处理器在返回响应之前合并请求特定的元数据。例如，这个处理器从模型字段设置产品的标题和描述：

```rust
use laravel::head::{self, Head};
use laravel::prelude::*;
use laravel::view::View;

use crate::models::Product;

pub async fn show(product: Product) -> laravel::Result<View> {
    head::merge(Head::new().title(&product.name).description(&product.summary));

    Ok(view("products.show", data! { product }))
}
```

<a name="rendering-the-head"></a>
## 渲染 head

新建应用已经在 Inertia 的根视图中渲染 head 元数据。如果你为服务端渲染的视图创建布局，也请在其中包含 head 辅助函数。

<a name="in-views"></a>
### 在视图中

在布局的 `<head>` 中调用 `head()`，紧跟在 `charset`、`viewport` 等静态标签之后：

```html
<!-- resources/views/layouts/app.html -->

<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    {{ head() }}
</head>
```

由于 head 与视图一起渲染，请在处理器返回之前调用 `head::merge`。用 [`vite(..)`](/rust/docs/templates#assets-with-vite) 在 `{{ head() }}` 之后加载样式表和脚本。

<a name="in-inertia-pages"></a>
### 在 Inertia 页面中

Inertia 的[根视图](/rust/docs/inertia#the-root-view)使用 `{{ inertia_head }}` 而不是 `head()` 来渲染 head。Laravel 还会把页面的标签放进 `head` prop，以便 Inertia 客户端在用户于页面之间导航时更新文档 head。新建应用通过在 `resources/js/app.tsx` 中启用 `serverHead` 选项来实现这一点：

```ts
createInertiaApp({
    serverHead: true,
    // ...
});
```

不要使用 Inertia 客户端的 `title` 回调，因为 Laravel 已经在服务器端应用了你的[标题模板](#titles)。用 `head::merge` 设置标题、描述和社交标签，Inertia 的 `<Head>` 组件只用于服务器不渲染的标签（如果两者都设置 `<title>`，客户端会在水合后覆盖标题，而爬虫仍然看到服务器端的标题）。

[局部重载](/rust/docs/inertia#lazy-deferred-and-other-props)（例如 `router.reload({ only: ['reviews'] })`）会省略 `head` prop，因此页面在刷新其他 prop 时保留现有的 head 标签。

<a name="setting-defaults"></a>
## 设置默认值

开箱即用，Laravel 会在每个页面标题后附加应用名称，例如 `About · Laravel`。大多数应用还希望每个页面都有默认描述、规范 URL 和社交标签。请在 `src/app.rs` 的 `with_head` 中配置默认值：

```rust
use laravel::head::{Head, OgType, TwitterCard};
use laravel::prelude::*;

Application::configure()
    .with_head(|head, config| {
        head.defaults(
            Head::new()
                .description("Build something great.")
                .canonical()
                .og_type(OgType::Website)
                .og_site_name(&config.app.name)
                .twitter_card(TwitterCard::SummaryLargeImage),
        );
    })
```

`canonical()` 会为当前 URL 输出 `<link rel="canonical">` 标签，并去掉查询字符串，因此 `/products?utm_source=news` 和 `/products` 共享同一个规范 URL。要保留特定查询参数（例如分页），请使用 `canonical_with_query(["page"])`。要指向完全不同的 URL，请使用 `canonical_url("/products/1")`。

<a name="titles"></a>
### 标题

页面标题会按标题模板格式化，其中 `%s` 会被替换为页面的标题。默认模板是 `%s · {app name}`，因此 `title("About")` 会渲染为 `About · Laravel`。没有标题的页面只渲染应用名称，而在全局默认值中设置的 `title(...)` 会按原样渲染，不套用模板。

要全局或为某个路由组（例如管理后台）自定义模板，请调用 `title_template`。要在单个页面上绕过模板，请使用 `exact_title`：

```rust
Head::new().title_template("%s | Laravel News")

Head::new().exact_title("Laravel | The Rust Web Framework")
```

<a name="error-pages"></a>
### 错误页面

默认情况下，每个错误页面都使用其 HTTP 状态原因短语作为标题，例如 `Not Found · Laravel`。由于搜索引擎不应索引错误页面（而且 `404` 页面配上一段更清晰的描述会更好），请在 `with_head` 中使用 `errors` 配置所有错误页面的元数据，使用 `error` 配置特定状态码的元数据：

```rust
use laravel::head::{Head, Robots};
use laravel::prelude::*;

Application::configure()
    .with_head(|head, _| {
        head.errors(Head::new().robots([Robots::NoIndex, Robots::Follow]));

        head.error(
            404,
            Head::new().description("The page you are looking for could not be found."),
        );
    })
```

错误元数据会覆盖任何路由或处理器元数据，并应用于[错误视图](/rust/docs/errors#error-pages)、[Inertia 错误页面](/rust/docs/inertia#error-pages)和自定义[渲染器](/rust/docs/errors#rendering-errors)。除非错误元数据显式设置了规范链接，否则错误页面会省略它。

<a name="metadata-for-routes"></a>
## 为路由设置元数据

当页面元数据是静态的，例如联系页面的标题，或整个管理后台的 `robots` 规则，请用 `with_head` 把 `Head` 直接附加到路由、路由组或资源路由上：

```rust
use laravel::head::{Head, Robots};
use laravel::prelude::*;

pub fn routes(route: &mut Router) {
    route
        .view("/contact", "contact")
        .with_head(Head::new().title("Contact Us").description("Get in touch."));

    route
        .with_head(Head::new().robots(Robots::None))
        .prefix("/admin")
        .group(|route| {
            route
                .get("/dashboard", admin::dashboard)
                .with_head(Head::new().title("Dashboard"));
        });
}
```

当嵌套组或路由设置了同一个标签时，Laravel 使用最具体的值：路由的元数据覆盖其所在组的元数据，内层组的元数据覆盖外层组的元数据。

<a name="metadata-for-a-page"></a>
## 为页面设置元数据

大多数元数据取决于当前请求，例如某个具体产品的名称和照片。请在响应渲染之前，在处理器或中间件中调用 `head::merge`。你可以在一次请求中多次调用 `head::merge`，后调用的会覆盖先调用的。

例如，这个处理器根据 `image_url` 和 `image_alt` 列设置产品的 Open Graph 图片，并对搜索引擎隐藏未发布的草稿：

```rust
use laravel::head::{self, Head, OgImage, OgType};
use laravel::prelude::*;
use laravel::view::View;

use crate::models::Product;

pub async fn show(product: Product) -> laravel::Result<View> {
    head::merge(
        Head::new()
            .title(&product.name)
            .og_type(OgType::Website)
            .og_image(
                OgImage::new(&product.image_url)
                    .alt(&product.image_alt)
                    .size(1200, 630),
            ),
    );

    if product.published_at.is_none() {
        head::merge(Head::new().hidden_from_robots());
    }

    Ok(view("products.show", data! { product }))
}
```

由于 `head::merge` 接受任何实现了 `Into<Head>` 的类型，你可以为模型实现 `From<&Product> for Head`，然后在处理器中直接传入模型的引用：

```rust
use laravel::head::Head;

impl From<&Product> for Head {
    fn from(product: &Product) -> Self {
        Head::new().title(&product.name).description(&product.summary)
    }
}
```

```rust
pub async fn show(product: Product) -> laravel::Result<View> {
    head::merge(&product);

    Ok(view("products.show", data! { product }))
}
```

<a name="how-layers-combine"></a>
### 各层如何合并

Laravel 按从低到高的优先级合并五个层的元数据：

1. 应用名称，用作回退标题。
2. 在 `src/app.rs` 中通过 `head.defaults(...)` 注册的全局默认值。
3. 附加到路由组的元数据，然后是直接附加到路由的元数据。
4. 请求期间每次 `head::merge(...)` 调用，按调用顺序。
5. 在错误响应上，HTTP 状态原因短语作为标题，然后是 `head.errors(...)` 和 `head.error(status, ...)`。

对于 `title`、`description` 等单值标签，最高层优先，而较低层保留它们的其他标签（因此当处理器只设置标题时，路由的描述仍然完好）。像备用语言这样的可重复标签会合并，除非更高层重新定义了同一条目。页面的 Open Graph 图片、视频或音频会替换全局默认值中的对应项，因此产品的照片不会与站点默认社交图片一起渲染。

<a name="open-graph-and-twitter"></a>
## Open Graph 与 Twitter

当有人在社交媒体或聊天应用中分享链接时，链接预览会读取页面的 Open Graph 和 Twitter Card 标签。在[前面配置了全局默认值](#setting-defaults)的情况下，在 `/products/1` 处理器中调用 `head::merge`：

```rust
use laravel::head::{self, Head, OgImage};

head::merge(
    Head::new()
        .title("Trail Running Shoes")
        .description("Lightweight waterproof shoes built for mountain trails.")
        .og_image(OgImage::new("/images/shoes.jpg").alt("Trail Running Shoes")),
);
```

会在文档的 `<head>` 中生成以下标签：

```html
<title>Trail Running Shoes · Laravel</title>
<meta name="description" content="Lightweight waterproof shoes built for mountain trails.">
<link rel="canonical" href="https://example.com/products/1">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Laravel">
<meta property="og:title" content="Trail Running Shoes · Laravel">
<meta property="og:description" content="Lightweight waterproof shoes built for mountain trails.">
<meta property="og:image" content="https://example.com/images/shoes.jpg">
<meta property="og:image:alt" content="Trail Running Shoes">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="Trail Running Shoes · Laravel">
<meta name="twitter:description" content="Lightweight waterproof shoes built for mountain trails.">
<meta name="twitter:image" content="https://example.com/images/shoes.jpg">
<meta name="twitter:image:alt" content="Trail Running Shoes">
```

一旦页面有任何 Open Graph 标签，`og:title` 和 `og:description` 就会自动回退到页面的标题和描述。类似地，一旦页面有 Twitter 标签（例如默认 card），Twitter 标签会回退到 Open Graph 的值。你用 `og_title`、`og_description`、`twitter_title`、`twitter_description` 或 `twitter_image` 显式设置的任何值始终优先于这些回退值。

像 `/images/shoes.jpg` 这样的相对图片路径会自动扩展为绝对 URL，因为社交爬虫需要完整 URL。

<a name="icons-hints-and-other-tags"></a>
## 图标、提示与其他标签

浏览器还会读取 `<head>` 中的 favicon、主题色、资源预加载以及 RSS 或 Atom 订阅源。大多数应用在 `with_head` 的 `head.defaults(...)` 中一次性配置这些内容：

```rust
use laravel::head::{Feed, Head, Icon, ImageType, Link, Media, Preload};

head.defaults(
    Head::new()
        .theme_color("#ffffff")
        .theme_color_for(Media::Dark, "#111827")
        .icon(Icon::new("/favicon.svg").mime(ImageType::Svg))
        .apple_touch_icon(Icon::new("/apple-touch-icon.png").sizes("180x180"))
        .manifest("/site.webmanifest")
        .preconnect("https://fonts.bunny.net")
        .preload("/fonts/inter.woff2", Preload::Font)
        .alternate("fr", "https://example.com/fr/about")
        .feed(Feed::atom("/feed.atom").title("Laravel Atom"))
        .meta("format-detection", "telephone=no")
        .link(
            Link::new("search", "/opensearch.xml")
                .attr("type", "application/opensearchdescription+xml"),
        ),
);
```

对于没有专用辅助方法的标签，请使用 `meta` 或 `link`，如最后两行所示。

在分页页面上，把你的分页器传给 `paginated`。它会在规范 URL 中保留分页器的页码参数（例如 `page` 或 `cursor`），并在存在相邻页面时输出 `<link rel="prev">` 和 `<link rel="next">` 标签：

```rust
use laravel::head::{self, Head};
use laravel::prelude::*;
use laravel::view::View;

use crate::models::Product;

pub async fn index() -> laravel::Result<View> {
    let products = Product::query().order_by(Product::id).paginate(15).await?;

    head::merge(Head::new().paginated(&products));

    Ok(view("products.index", data! { products }))
}
```

如果你手工构建分页链接而不是使用分页器，请直接设置 `canonical_with_query(["page"])`、`prev_page` 和 `next_page`。

<a name="structured-data"></a>
## 结构化数据

搜索引擎会读取 JSON-LD 结构化数据来显示富媒体结果，例如在搜索列表中展示产品的价格和库存状态。在 `Head` 上调用 `schema` 可以输出 JSON-LD 脚本。`laravel::head::schema` 模块包含 `Article`、`BlogPosting`、`Product`、`Offer`、`Brand`、`Breadcrumbs`、`Faq`、`Organization`、`Person`、`WebPage` 和 `WebSite` 的构建器：

```rust
use laravel::head::schema::{Availability, Breadcrumbs, Offer, Product};
use laravel::head::{self, Head};

head::merge(
    Head::new()
        .schema(
            Product::new().name("Running shoes").offers(
                Offer::new()
                    .price(49.99)
                    .currency("USD")
                    .availability(Availability::InStock),
            ),
        )
        .schema(
            Breadcrumbs::new()
                .item("Home", "https://example.com")
                .item("Shop", "https://example.com/shop"),
        ),
);
```

对于其他任何 schema.org 类型，请用 `Thing` 动态构建，例如 `Thing::new("Recipe").set("name", "Pancakes")`。如果你在整个应用中复用自定义 schema 类型，请为 `Serialize` 结构体实现 `Schema`：

```rust
use laravel::head::schema::Schema;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct JobPosting {
    title: String,
}

impl Schema for JobPosting {
    fn schema_type(&self) -> &str {
        "JobPosting"
    }
}
```

请省略空字段，而不要传空字符串或 `None`。在[调试模式](/rust/docs/configuration#debug-mode)下，包含空值的 schema 会渲染失败并报告出错的字段路径；在生产环境中，Laravel 会记录警告并省略该 schema。

<a name="testing-the-head"></a>
## 测试 head

在 [HTTP 测试](/rust/docs/testing#making-requests)中，对响应调用 `assert_head()`，可以用相同的断言检查 HTML 视图的 `<head>` 或 Inertia 页面的 `head` prop：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn product_pages_have_social_tags(app: Application) {
    app.get("/products/1")
        .await
        .assert_head()
        .title("Trail Running Shoes · Laravel")
        .meta("og:title", "Trail Running Shoes · Laravel")
        .link("canonical", "http://localhost/products/1")
        .schema("Product")
        .missing("robots");
}
```

| 断言 | 检查内容 |
| --- | --- |
| `title(text)` | head 包含唯一一个具有给定文本的 `<title>`。 |
| `meta(name, content)` | 具有给定 `name` 或 `property` 的 `<meta>` 标签具有预期内容。 |
| `link(rel, href)` | `<link>` 标签具有给定的 `rel` 和 URL。 |
| `schema(type)` | JSON-LD schema 具有给定的 `@type`，例如 `Product`。 |
| `has(key)`、`missing(key)` | 匹配该键的标签存在或不存在（例如 `robots`、`og:title` 或 `canonical`）。 |

要验证[局部重载](/rust/docs/inertia#testing-partial-reloads)省略了 `head` prop，请重新加载页面并断言 `missing("head")`：

```rust
#[laravel::test]
async fn reviews_reload_without_the_head(app: Application) {
    app.get("/products/1")
        .await
        .assert_inertia()
        .reload_only(&["reviews"])
        .await
        .missing("head");
}
```
