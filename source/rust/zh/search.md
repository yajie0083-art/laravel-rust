# 搜索

- [简介](#introduction)
- [配置](#configuration)
    - [搜索引擎](#search-engines)
    - [创建索引](#creating-indexes)
- [让模型可搜索](#making-models-searchable)
    - [标记字段](#marking-fields)
    - [各引擎的行为差异](#engine-specific-behavior)
    - [命名索引](#naming-the-index)
    - [选择哪些行可被搜索](#choosing-which-rows-are-searchable)
- [搜索](#searching)
    - [筛选与排序](#filtering-and-ordering)
    - [加载关联](#loading-relationships)
    - [分页](#pagination)
    - [引擎选项](#engine-options)
- [语义搜索](#semantic-search)
    - [为模型生成嵌入](#embedding-your-models)
    - [按含义搜索](#searching-by-meaning)
    - [混合搜索](#hybrid-search)
    - [交由引擎生成嵌入](#letting-the-engine-embed)
- [保持索引同步](#keeping-the-index-in-sync)
    - [队列同步](#queueing-syncs)
    - [跳过模型事件的写入](#writes-that-skip-model-events)
    - [暂停同步](#pausing-syncing)
    - [导入与清空](#importing-and-flushing)
- [自定义引擎](#custom-engines)
- [测试](#testing)

<a name="introduction"></a>
## 简介

Laravel 可以为你的[模型](/rust/docs/models)添加全文搜索和语义搜索。例如，博客可以让读者按标题和正文搜索文章，同时只显示已发布的条目。你在模型上标记搜索应读取的字段，然后 `Post::search("rust")` 就会返回匹配的文章，并且可以像任何模型查询一样筛选、排序和分页：

```rust
use laravel::model::model;
use laravel::search::Searchable;
use laravel::time::Timestamp;

#[model(searchable)]
pub struct Post {
    pub id: i64,
    #[search]
    pub title: String,
    #[search(full_text)]
    pub body: String,
    #[search(filterable)]
    pub published: bool,
    #[search(filterable, sortable)]
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

impl Searchable for Post {}
```

处理器随后把读者的搜索词传给 `Post::search`，取回匹配的文章：

```rust
let posts = Post::search(terms)
    .filter(Post::published.eq(true))
    .limit(15)
    .get()
    .await?;
```

默认情况下，Laravel 使用 `database` 引擎，它直接针对模型的表运行每次搜索，使用 `LIKE` 条件和数据库的全文索引。由于它不需要额外服务，也不需要单独复制你的数据，因此非常适合作为起点。

当应用的需求超出数据库搜索的能力时，例如读者期望拼写容错，或者某张表有数百万行，你可以只修改环境变量就切换到 [Meilisearch](#meilisearch)、[Typesense](#typesense) 或 [Turbopuffer](#turbopuffer)。这些服务会为可搜索的行维护专用索引，当模型发生变化时，Laravel 会保持该索引[同步](#keeping-the-index-in-sync)。无论使用哪种引擎，模型定义和搜索查询都保持不变。

<a name="configuration"></a>
## 配置

搜索是一个可选的 Cargo feature。请在应用的 `Cargo.toml` 中为 `laravel-rust` 启用 `search`：

```toml
[dependencies]
laravel-rust = { version = "1", features = ["database-postgres", "search"] }
```

Laravel 从环境变量读取搜索设置。默认值适用于大多数应用：

| 变量 | 默认值 | 作用 |
| --- | --- | --- |
| `SEARCH_ENGINE` | `database` | 选择搜索引擎：`database`、`meilisearch`、`typesense`、`turbopuffer` 或 `discard`。 |
| `SEARCH_QUEUE` | `false` | 通过[队列任务](#queueing-syncs)运行索引同步，而不是在请求期间执行。 |
| `SEARCH_PREFIX` | 无前缀 | 为每个索引名称和同步锁键添加文本前缀（例如 `staging_`），避免共用搜索服务或缓存的应用相互冲突。 |

<a name="search-engines"></a>
### 搜索引擎

`database` 引擎直接搜索 PostgreSQL、MySQL、MariaDB 和 SQLite，不需要额外的环境变量。如果你想禁用索引和搜索，例如在与生产环境共用数据库的预发布服务器上，请设置 `SEARCH_ENGINE=discard`。`discard` 引擎不存储任何内容、找不到任何结果，也从不调用你的[嵌入器](#embedding-your-models)。

要使用专用搜索服务，请在 `.env` 文件中设置 `SEARCH_ENGINE` 以及该服务的凭据。

<a name="meilisearch"></a>
#### Meilisearch

[Meilisearch](https://www.meilisearch.com) 是一个开源搜索引擎，可以自托管，也可以在 Meilisearch Cloud 上运行。请设置 `SEARCH_ENGINE`、服务器 URL 以及主密钥或 API 密钥：

```ini
SEARCH_ENGINE=meilisearch
MEILISEARCH_HOST=http://127.0.0.1:7700
MEILISEARCH_KEY=masterKey
```

`MEILISEARCH_HOST` 默认为 `http://localhost:7700`。如果本地服务器启动时没有设置主密钥，可以不给 `MEILISEARCH_KEY` 赋值。

<a name="typesense"></a>
#### Typesense

[Typesense](https://typesense.org) 是一个开源搜索引擎，可以自托管，也可以在 Typesense Cloud 上运行。请设置 `SEARCH_ENGINE` 以及服务器的 host、port、protocol 和 API 密钥：

```ini
SEARCH_ENGINE=typesense
TYPESENSE_HOST=localhost
TYPESENSE_PORT=8108
TYPESENSE_PROTOCOL=http
TYPESENSE_API_KEY=xyz
```

`TYPESENSE_HOST` 默认为 `localhost`，`TYPESENSE_PORT` 默认为 `8108`，`TYPESENSE_PROTOCOL` 默认为 `http`。

<a name="turbopuffer"></a>
#### Turbopuffer

[Turbopuffer](https://turbopuffer.com) 是一个构建在对象存储之上的托管搜索引擎。请设置 `SEARCH_ENGINE`、API 密钥，以及区域（如果与默认的 `gcp-us-central1` 不同）：

```ini
SEARCH_ENGINE=turbopuffer
TURBOPUFFER_API_KEY=your-api-key
TURBOPUFFER_REGION=gcp-us-central1
```

<a name="creating-indexes"></a>
### 创建索引

专用搜索引擎会维护由你的[字段标记](#marking-fields)推导出的索引设置，例如哪些字段可搜索、可筛选、可排序。运行 `search:index` 可以创建缺失的索引并推送这些设置：

```shell
laravel search:index
```

是否需要事先运行 `search:index` 取决于所用引擎：

- **Meilisearch** 在筛选、排序或使用嵌入器之前必须先运行 `search:index`，因为在这些设置被推送之前，Meilisearch 会拒绝筛选和排序。Laravel 会等待设置更新完成，因此部署后立即执行的搜索就能用上这些设置。
- **Typesense** 会在第一次写入时自动创建缺失的集合，因此只有在向已有集合添加新的标记字段时才需要 `search:index`。
- **Turbopuffer** 会在每次写入时自动创建命名空间并应用你的 schema，因此你可以立即开始写入文档，无需先运行 `search:index`（运行它会提前推送 schema 变更，而不必等到下一次写入）。
- **`database` 和 `discard`** 不维护单独的索引，因此 `search:index` 和 `search:delete-index` 会提示没有可执行的操作。

Typesense 和 Turbopuffer 都无法更改已有字段的类型，因此在修改某个标记字段的 Rust 类型后，请运行 `search:delete-index`、`search:index` 和 `search:import` 重建索引。没有变化时再次运行 `search:index` 是安全的，因此你仍然可以在部署脚本中把它放在 `search:import` 之前。

要创建或更新单个模型的索引，请传入它的结构体名称或索引名称（带不带 `SEARCH_PREFIX` 都可以；例如前缀为 `staging_` 时，`staging_posts` 和 `posts` 都能匹配 `Post`）：

```shell
laravel search:index Post
```

搜索尚不存在的索引会返回空结果（`raw` 则返回 `null`），而不是报错，因此在你第一次导入之前页面仍能正常工作。如果新服务器上的搜索完全找不到结果，请检查 `SEARCH_PREFIX` 是否与创建索引时使用的前缀一致。

要删除索引及其所有文档和设置（例如用 `searchable(index = "..")` 重命名索引之后），请用模型名称或索引名称运行 `search:delete-index`。除非名称已经以 `SEARCH_PREFIX` 开头，否则该前缀会自动加上：

```shell
laravel search:delete-index Post
laravel search:delete-index old_posts
```

当索引不存在时，该命令会提示没有可删除的内容，但仍会成功返回；无论哪种引擎、哪个名称都是如此，因此删除旧索引的部署脚本可以重复运行。

<a name="making-models-searchable"></a>
## 让模型可搜索

要让模型可搜索，请在它的 `#[model(..)]` 属性中添加 `searchable`，用 `#[search]` 标记搜索要读取的字段，并实现 `Searchable`。`Searchable` 上的每个方法都有默认实现，因此一个空实现块就足以开始：

```rust
// src/models/post.rs
use laravel::model::model;
use laravel::search::Searchable;

#[model(searchable)]
pub struct Post {
    pub id: i64,
    #[search]
    pub title: String,
    #[search(filterable)]
    pub published: bool,
}

impl Searchable for Post {}
```

<a name="marking-fields"></a>
### 标记字段

搜索只读取你标记的字段，因此 `stripe_customer_id` 这类未标记的列不会进入索引。单独使用 `#[search]` 会把字段标记为可搜索文本。如果你希望某个文本字段的匹配排名高于另一个（在支持字段权重的引擎上），请传入 `weight`：

```rust
use laravel::model::model;
use laravel::search::Searchable;

#[model(searchable)]
pub struct Post {
    pub id: i64,
    #[search(weight = 3)]
    pub title: String,
    #[search]
    pub body: String,
}

impl Searchable for Post {}
```

筛选和排序也需要标记，因为搜索只能对索引跟踪的字段进行筛选或排序。把字段标记为 `filterable` 即可在搜索查询中筛选它，标记为 `sortable` 即可排序它。同一个字段可以同时带有两者：

```rust
#[search(filterable, sortable)]
pub created_at: Timestamp,
```

文本字段也可以是可筛选或可排序的。当某个字段既要匹配搜索词又允许筛选时（例如读者既可以输入搜索、也可以从下拉框中选择的分类），请在 `filterable` 或 `sortable` 旁边写上 `text`：

```rust
#[search(text, filterable)]
pub category: String,
```

每种字段标记都控制索引如何对待该字段：

| 标记 | 作用 |
| --- | --- |
| `#[search]` 或 `#[search(text)]` | 把字段标记为可搜索文本。 |
| `#[search(weight = 3)]` | 在支持权重的引擎上，让该文本字段的匹配排名高于权重更低的字段。 |
| `#[search(filterable)]` | 让字段可用于搜索筛选。 |
| `#[search(sortable)]` | 让字段可用于搜索结果的排序。 |

文本标记适用于 `String` 字段，而 `filterable` 和 `sortable` 适用于任何标量列。模型的主键始终会被索引，无需标记即可筛选或排序。主键不能标记为文本搜索；如果某个查询可能是 ID，请在处理器中改为按主键查找该行。

<a name="engine-specific-behavior"></a>
### 各引擎的行为差异

虽然模型定义和搜索查询在不同引擎之间保持不变，但每个引擎在文本匹配、字段索引和结果排序方面都有自己的优势和细节。在选择或切换引擎时，请留意以下内容。

<a name="database-engine"></a>
#### Database

在 `database` 引擎上，单独使用 `#[search]` 会执行不区分大小写的子串 `LIKE` 匹配（`%terms%`），并忽略 `weight`。为了获得更好的性能或更严格的匹配，你可以在数据库查询中使用另外两种文本标记：

- `#[search(prefix)]` 执行前缀 `LIKE` 匹配（`terms%`），可以使用标准索引，适合电子邮件地址或 slug 之类的字段。
- `#[search(full_text)]` 执行基于词的全文搜索并按相关性排序，适合个人简介或文章正文这类长文本。

```rust
use laravel::model::model;
use laravel::search::Searchable;

#[model(searchable)]
pub struct User {
    pub id: i64,
    #[search]
    pub name: String,
    #[search(prefix)]
    pub email: String,
    #[search(full_text)]
    pub bio: String,
}

impl Searchable for User {}
```

专用引擎会把 `prefix` 和 `full_text` 与 `#[search]` 同等对待，因为它们本身就会自动处理分词、前缀匹配和全文索引。

在 PostgreSQL、MySQL 和 MariaDB 上，`full_text` 字段需要全文索引。请在表的迁移中用 [`table.full_text`](/rust/docs/schema#creating-indexes) 创建它：

```rust
table.text("body");
table.full_text(["body"]);
```

<a name="meilisearch-and-typesense"></a>
#### Meilisearch 与 Typesense

Meilisearch 和 Typesense 会按整词和词前缀匹配，并支持拼写容错，而不是匹配任意子串，因此 `onara` 不会匹配 "Editorial Carbonara"，而 `otw` 会匹配 "Taylor Otwell"。

在 Typesense 上，主键以文本形式存储，因此搜索无法按主键排序，也无法用 `lt`、`le`、`gt` 或 `ge` 筛选它（只能用 `eq`、`ne`、`is_in` 和 `is_not_in`）。

<a name="turbopuffer-engine"></a>
#### Turbopuffer

Turbopuffer 按整词匹配，并把搜索词的最后一个词当作前缀。Turbopuffer 不支持对带有搜索词的查询排序，因此除非搜索词为空，否则 `order_by`、`latest` 和 `oldest` 在那里会失败。

<a name="naming-the-index"></a>
### 命名索引

默认情况下，每个可搜索模型的索引以其表名命名，并在前面加上 `SEARCH_PREFIX`。在 `database` 引擎上，索引就是表本身。如果你希望使用不同的索引名称（例如两个模型共用一张表），请把 `index` 传给 `searchable`：

```rust
#[model(searchable(index = "articles"))]
pub struct Post {
    // ...
}
```

<a name="choosing-which-rows-are-searchable"></a>
### 选择哪些行可被搜索

默认情况下，模型表中的每一行都可被搜索。当只有部分行应出现在搜索结果中时（例如只包含已发布的文章、绝不包含草稿），请在 `Searchable` 上实现 `indexed`。它接收模型的查询并缩小范围。每次搜索、同步和导入都从它返回的查询开始：

```rust
use laravel::db::Builder;
use laravel::search::Searchable;

impl Searchable for Post {
    fn indexed(query: Builder<Self>) -> Builder<Self> {
        query.filter(Post::published.eq(true))
    }
}
```

由于 `indexed` 使用普通的模型查询，它支持任何条件，包括关联条件和用 `with` 进行预加载。例如，论坛可以只让至少有一条回复的主题可被搜索。关联的 `exists` 条件来自 `Relation` trait，因此请在模型文件中导入它：

```rust
use laravel::db::Builder;
use laravel::model::Relation;
use laravel::search::Searchable;

impl Searchable for Post {
    fn indexed(query: Builder<Self>) -> Builder<Self> {
        query.filter(Post::comments.exists())
    }
}
```

<a name="searching"></a>
## 搜索

在模型的 `#[model(searchable)]` 属性中添加 `searchable` 后，模型就获得了 `search` 方法。把搜索词传给 `Post::search` 并调用 `get`，即可取回匹配的模型，默认按相关性排序。例如，下面的处理器使用 [`#[laravel::query]`](/rust/docs/requests#query-string-input) 结构体读取 `q` 查询参数，并以 JSON 返回匹配的文章：

```rust
use laravel::prelude::*;

use crate::models::Post;

#[laravel::query]
pub struct PostSearch {
    #[default]
    q: String,
}

pub async fn index(
    Query(search): Query<PostSearch>,
) -> laravel::Result<Json<Vec<Post>>> {
    let posts = Post::search(&search.q).get().await?;

    Ok(Json(posts))
}
```

除了 `get`，你还可以只取最佳匹配、限制结果数量，或者在不加载模型的情况下只取匹配的主键：

```rust
let post = Post::search("rust").first().await?;

let posts = Post::search("rust").limit(5).get().await?;

let ids = Post::search("rust").keys().await?;
```

`first` 返回 `Option<Post>`，没有匹配行时为 `None`。

`Post::search` 返回一个 `laravel::search::Query<Post>`。如果多个处理器给搜索添加相同的筛选条件，例如公开搜索页和管理页都只搜索已发布的文章，你可以写一个接收并返回该类型的函数：

```rust
use laravel::search::Query;

use crate::models::Post;

fn published(search: Query<Post>) -> Query<Post> {
    search.filter(Post::published.eq(true))
}
```

<a name="filtering-and-ordering"></a>
### 筛选与排序

搜索接受与模型查询相同的筛选条件。例如，博客的搜索框可以把结果限制为已发布的文章：

```rust
let posts = Post::search(terms)
    .filter(Post::published.eq(true))
    .get()
    .await?;
```

默认情况下，结果按相关性排序。如果你的搜索页允许用户覆盖相关性排序（例如把匹配的文章按最新优先排序，或按价格排序商品），请调用 `order_by`、`latest` 或 `oldest`：

```rust
let posts = Post::search(terms)
    .filter(Post::published.eq(true))
    .latest(Post::created_at)
    .get()
    .await?;
```

有些筛选只在读者要求时才应用，例如从搜索框旁边的下拉框中选择的分类。与其分多步构建搜索，不如把可选值传给 `when_some`。Laravel 只在值为 `Some` 时应用该筛选，并把其中的值传给它。如果 `Post` 有一个标记为 `#[search(filterable)]` 的 `category` 字段，处理器可以只在请求带有 `category` 查询参数时才按其筛选：

```rust
use laravel::prelude::*;

use crate::models::Post;

#[laravel::query]
pub struct PostSearch {
    #[default]
    q: String,
    category: Option<String>,
}

pub async fn index(
    Query(search): Query<PostSearch>,
) -> laravel::Result<Json<Vec<Post>>> {
    let posts = Post::search(&search.q)
        .when_some(search.category, |query, category| {
            query.filter(Post::category.eq(category))
        })
        .get()
        .await?;

    Ok(Json(posts))
}
```

`when` 对 `bool` 做同样的事，例如 `.when(only_published, |search| search.filter(Post::published.eq(true)))`。

每个 `filter` 用一个值比较一个字段，使用 `eq`、`ne`、`lt`、`le`、`gt` 或 `ge`；或者用一组值比较，使用 `is_in` 或 `is_not_in`。每个匹配项都必须通过你添加的每个筛选。要匹配同一个字段的多个值中的任意一个（例如属于两个分类中任一个的文章），请使用 `is_in`：

```rust
let posts = Post::search(terms)
    .filter(Post::published.eq(true))
    .filter(Post::category.is_in(["go", "rust"]))
    .get()
    .await?;
```

筛选必须针对标记为 `filterable` 的字段或模型的主键，排序必须针对标记为 `sortable` 的字段或主键。

搜索查询不支持复合条件（`&`、`|`、`!`）以及仅限 SQL 的条件（`like`、关联的 `has`、`db::raw!`）。请改为把仅限 SQL 的约束放进 [`indexed`](#choosing-which-rows-are-searchable)。

<a name="loading-relationships"></a>
### 加载关联

当结果需要关联模型时（例如每篇文章的作者），请调用 `with`。它会像模型查询的 `with` 一样，把关联[预加载](/rust/docs/model-relationships#eager-loading)到返回的模型上：

```rust
let posts = Post::search(terms)
    .with(Post::author)
    .get()
    .await?;
```

要在该模型的每次搜索中预加载某个关联，请在 [`indexed`](#choosing-which-rows-are-searchable) 内调用 `with`。

<a name="pagination"></a>
### 分页

要对搜索结果分页，请调用 `paginate` 或 `simple_paginate`。两者都返回与模型查询相同的[分页器](/rust/docs/pagination)，并且它们的页面链接会保留请求的完整查询字符串，因此 `/posts?q=rust` 的第 2 页会链接到 `/posts?q=rust&page=2`：

```rust
use laravel::pagination::Paginator;
use laravel::prelude::*;

use crate::models::Post;

#[laravel::query]
pub struct PostSearch {
    #[default]
    q: String,
}

pub async fn index(
    Query(search): Query<PostSearch>,
) -> laravel::Result<Json<Paginator<Post>>> {
    let posts = Post::search(&search.q)
        .filter(Post::published.eq(true))
        .paginate(15)
        .await?;

    Ok(Json(posts))
}
```

`paginate` 会统计每个匹配行，以便显示总页数。如果你只需要上一页和下一页链接，请调用 `simple_paginate` 跳过统计。

<a name="engine-options"></a>
### 引擎选项

每个搜索服务都提供 Laravel 未封装的设置，例如 Meilisearch 的 `matchingStrategy` 或 Typesense 的 `num_typos`。把它们以 JSON 传给 `options`，Laravel 会把它们合并进发出的请求。`database` 引擎不发送请求，因此在那里使用 `options` 或 `raw` 的搜索会失败：

```rust
use serde_json::json;

let posts = Post::search(terms)
    .options(json!({ "matchingStrategy": "all" }))
    .get()
    .await?;
```

当你需要比已加载模型更多的引擎响应内容时（例如 Meilisearch 的高亮片段），请调用 `raw` 而不是 `get`。它把引擎的完整 JSON 响应作为 `serde_json::Value` 返回。默认情况下，Laravel 只向 Meilisearch 和 Typesense 请求每个文档的主键，因此如果你希望在原始响应中包含额外字段，请在 Meilisearch 上传入 `attributesToRetrieve`（或在 Typesense 上传入 `include_fields`）：

```rust
use serde_json::json;

let response = Post::search(terms)
    .options(json!({
        "attributesToRetrieve": ["id", "title"],
        "attributesToHighlight": ["title"],
    }))
    .raw()
    .await?;

if let Some(hits) = response["hits"].as_array() {
    for hit in hits {
        let id = hit["id"].as_i64();
        let highlighted = hit["_formatted"]["title"].as_str();
        // ...
    }
}
```

任何与 Laravel 发送的参数同名的选项都会替换 Laravel 的值。例如，传入 Meilisearch 的 `filter` 会替换 Laravel 生成的筛选条件，传入 `limit` 会覆盖 Laravel 的分页大小。

传入原生筛选选项也是在跨不同字段表达 `OR` 条件的方式。由于它会替换 Laravel 构建的所有筛选条件（包括 `team_id` 之类的租户筛选），请把所有必需条件都写进表达式。例如，在 Meilisearch 上，`team_id`、`shared` 和 `user_id` 都标记为 `filterable` 时：

```rust
let filter = format!(
    "team_id = {} AND (shared = true OR user_id = {})",
    user.team_id, user.id
);

let posts = Post::search(terms)
    .options(json!({ "filter": filter }))
    .get()
    .await?;
```

<a name="semantic-search"></a>
## 语义搜索

文本搜索只能找到包含读者所写词语的文章，但读者常常会用不同的词来描述自己想要的内容。输入 "pasta recipes" 的人想要的是你那篇题为 "How I make carbonara" 的文章，尽管后者从未使用 "pasta" 这个词。

语义搜索按含义匹配文章。嵌入模型会把每篇文章的文本转换成嵌入，即一串数字，含义相近的文本在这串数字上彼此接近；每次搜索都会把读者的搜索词与已存储的嵌入进行比较。

<a name="embedding-your-models"></a>
### 为模型生成嵌入

要让模型可按含义搜索，请在 `#[model(..)]` 中声明它的嵌入，并指定嵌入模型输出的维度数，例如 OpenAI 的 `text-embedding-3-small` 为 1,536：

```rust
use laravel::model::model;
use laravel::search::Searchable;

#[model(searchable(embedding(dimensions = 1536)))]
pub struct Post {
    pub id: i64,
    #[search(weight = 3)]
    pub title: String,
    #[search(full_text)]
    pub body: String,
}

impl Searchable for Post {}
```

Laravel 如何存储这些向量取决于你的搜索引擎：

- **Meilisearch、Typesense 和 Turbopuffer** 会把每个模型的嵌入直接与其他字段一起存储在搜索索引中，因此数据库表不需要 `embedding` 列。添加 `embedding(...)` 之后，请运行 `search:index`（在 Meilisearch 和 Typesense 上），让索引包含向量字段，然后运行 [`search:import`](#importing-and-flushing) 为已有的行生成嵌入。
- **`database`** 会把每个模型的嵌入存储在模型表中名为 `embedding` 的向量列里（在 PostgreSQL（使用 pgvector）和 MariaDB 11.7+ 上受支持）。

<a name="storing-embeddings-in-your-database"></a>
#### 在数据库中存储嵌入

如果你使用 `database` 引擎，请在迁移中添加一个可为空的 `embedding` 向量列，维度数与嵌入相同。你的模型结构体不需要为此添加字段：

```rust
table.vector("embedding", 1536).nullable();
```

在 PostgreSQL 上，你可以链式调用 `.index()` 添加 HNSW 向量索引，从而在大表上加快语义搜索。要了解更多，请参阅[表结构构建器指南中关于向量列的部分](/rust/docs/schema#vector-columns)：

```rust
table.vector("embedding", 1536).nullable().index();
```

<a name="registering-an-embedder"></a>
#### 注册嵌入器

Laravel 本身不会调用嵌入服务，因此请在 `src/app.rs` 中用 `app.search().embed_with` 注册一个嵌入器函数。你的嵌入器接收一个 `Vec<String>`，并按相同顺序为每段输入文本返回一个 `laravel::db::Vector`：

```rust
// src/app.rs
use laravel::db::Vector;

Application::configure()
    .with_services(|app| {
        app.search().embed_with(|texts: Vec<String>| async move {
            // 使用 OpenAI 或其他服务生成嵌入……
            Ok(Vec::<Vector>::new())
        });
    })
    // ...
```

注册之后，Laravel 会在模型[同步](#keeping-the-index-in-sync)时为其生成嵌入（每次调用最多 100 行）。在 `database` 引擎上，Laravel 仍会在 `create!` 之后以及标记字段更新之后为模型生成嵌入，把向量保存到 `embedding` 列，而不会触发另一次同步。要为已存在的行生成嵌入，请运行 [`search:import`](#importing-and-flushing)。

<a name="customizing-the-embedded-text"></a>
#### 自定义被嵌入的文本

默认情况下，Laravel 会嵌入所有标记为搜索的非空文本字段（`#[search]`、`prefix`、`full_text` 或 `weight`），并用空行连接它们。未标记的列永远不会被嵌入，也不会发送到索引。

要自定义被嵌入的文本（例如当正文超出模型的 token 上限时只嵌入标题），请实现 `embedding_input`。由于 Laravel 无法判断 `embedding_input` 读取了哪些列，返回 `Some` 会导致每次更新都同步，除非你也覆盖了 [`needs_reindex`](#keeping-the-index-in-sync)：

```rust
use laravel::search::Searchable;

impl Searchable for Post {
    fn embedding_input(&self) -> Option<String> {
        Some(self.title.clone())
    }
}
```

当要嵌入的文本为空时，Laravel 会跳过对你的嵌入器的调用，并清除模型已存储的嵌入。

<a name="searching-by-meaning"></a>
### 按含义搜索

调用 `semantic` 可以按文章已存储的嵌入与读者搜索词的嵌入之间的接近程度排序，最相似的排在前面。Laravel 在搜索运行时嵌入搜索词，而不会直接匹配文章文本，因此 "pasta recipes" 能找到那篇 carbonara 文章：

```rust
let posts = Post::search("pasta recipes")
    .semantic()
    .limit(10)
    .get()
    .await?;
```

接近程度用余弦相似度衡量，1 表示含义完全相同，无关文本的值会趋近 0。在 `database` 引擎上，语义搜索默认只保留相似度至少为 `0.4` 的文章。Meilisearch、Typesense 和 Turbopuffer 会按相似度对所有文章排序，不设截断值。请传入 `min_similarity` 自行设置截断值：

```rust
let posts = Post::search(terms)
    .semantic()
    .min_similarity(0.5)
    .paginate(15)
    .await?;
```

在 Meilisearch 上，`min_similarity` 是 Meilisearch 排名分数的阈值，而不是余弦相似度的阈值，含义无关的文章在那里大约得 0.5 分。Turbopuffer 没有相似度截断值，因此在那里使用 `min_similarity` 会失败。

由于每个嵌入模型对余弦相似度分数的分布不同，你可能需要针对自己的数据调整 `min_similarity`：测试几个示例查询，并在不相关结果开始出现的位置提高阈值。

筛选、`with`、`limit` 和分页的行为与文本搜索相同。由于顺序由相似度决定，带有 `order_by`、`latest` 或 `oldest` 的语义搜索会失败，并在错误中说明冲突。搜索词为空的语义搜索或混合搜索也会失败，因为没有含义可比较，因此当搜索框为空时请回退到文本搜索。

<a name="hybrid-search"></a>
### 混合搜索

语义搜索可能漏掉包含精确关键词或产品编号的文章，而文本搜索会漏掉用不同措辞表达同一想法的文章。调用 `hybrid` 可以结合两者，把文本排名和语义排名合并，让在两者中都得分较高的文章排在前面：

```rust
let posts = Post::search(terms).hybrid().paginate(15).await?;
```

文本排名和语义排名默认权重相同（`1.0` 和 `1.0`）。要强调其中一个，请调用 `weights`，先传文本权重，再传语义权重。这些数字是相对的：传入 `1.0` 和 `2.0` 会让语义的作用是文本匹配的两倍，这在读者很少能猜中你确切术语的帮助中心里效果很好：

```rust
let posts = Post::search(terms)
    .hybrid()
    .weights(1.0, 2.0)
    .paginate(15)
    .await?;
```

`min_similarity` 设置混合搜索中语义部分的相似度下限，因此既不匹配读者用词、也不匹配其含义的文章永远不会出现。

每个引擎合并两种排名的方式各不相同，因此同一次搜索在不同引擎上可能得到不同的文章顺序。

<a name="letting-the-engine-embed"></a>
### 交由引擎生成嵌入

如果你不想从应用里调用嵌入服务，Meilisearch、Typesense 和 Turbopuffer 可以自行生成文档和搜索词的嵌入。你的模型只需要标准的 `#[model(searchable)]` 属性和文本标记，无需声明 `embedding(...)`，也无需 `embed_with` 回调：

```rust
use laravel::model::model;
use laravel::search::Searchable;

#[model(searchable)]
pub struct Post {
    pub id: i64,
    #[search(weight = 3)]
    pub title: String,
    #[search]
    pub body: String,
}

impl Searchable for Post {}
```

使用下面任一示例为你选择的引擎配置好嵌入环境变量之后，`semantic()` 和 `hybrid()` 就会自动生效。

<a name="typesense-embeddings"></a>
#### Typesense

把 `TYPESENSE_EMBEDDING_MODEL` 设置为 Typesense 支持的模型，例如其内置的 `ts/all-MiniLM-L12-v2`，然后运行 `laravel search:index`。该命令会添加一个 `embedding` 字段，由 Typesense 根据模型的文本字段计算：

```ini
TYPESENSE_EMBEDDING_MODEL=ts/all-MiniLM-L12-v2
```

<a name="turbopuffer-embeddings"></a>
#### Turbopuffer

把 `TURBOPUFFER_EMBEDDING_MODEL` 设置为你的区域中可用的某个 [Turbopuffer 嵌入模型](https://turbopuffer.com/docs/embedding)。Laravel 会把每篇文章的文本字段用空行连接后写入 `embedding_input` 属性，由 Turbopuffer 为其生成嵌入：

```ini
TURBOPUFFER_EMBEDDING_MODEL=openai/text-embedding-3-small
```

由于 Turbopuffer 按嵌入的 token 计费，请只运行一次 `laravel search:import` 为已有行生成嵌入，而不是每次部署都运行。如果命名空间里已经存在你设置 `TURBOPUFFER_EMBEDDING_MODEL` 之前的文档，请用 `search:delete-index`、`search:index` 和 `search:import` 重建命名空间。

<a name="meilisearch-embeddings"></a>
#### Meilisearch

如果使用 Meilisearch 自行运行的模型，请把 `MEILISEARCH_EMBEDDING_SOURCE` 设为 `huggingFace`；如果使用 OpenAI，则设为 `openAi`，并在 `MEILISEARCH_EMBEDDING_MODEL` 中指定模型名称。使用 OpenAI 模型还需要 `MEILISEARCH_EMBEDDING_API_KEY`：

```ini
MEILISEARCH_EMBEDDING_SOURCE=huggingFace
MEILISEARCH_EMBEDDING_MODEL=BAAI/bge-small-en-v1.5
```

```ini
MEILISEARCH_EMBEDDING_SOURCE=openAi
MEILISEARCH_EMBEDDING_MODEL=text-embedding-3-small
MEILISEARCH_EMBEDDING_API_KEY=sk-...
```

由于 Meilisearch 把嵌入器配置存储在每个索引的设置中，请运行 `laravel search:index`（即使应用是全新的、还没有数据也要运行），在你的可搜索索引上注册嵌入器。Meilisearch 会嵌入每个模型标记文本字段的前 400 字节，这些字段用空行连接。

如果你之后更改了来源、模型或标记的文本字段（或者取消设置 `MEILISEARCH_EMBEDDING_SOURCE`），请再次运行 `laravel search:index` 以更新或移除嵌入器。

如果你更愿意自行在每个索引的设置中配置嵌入器（例如带有自定义 `documentTemplate` 的嵌入器，如 [Meilisearch 的 AI 搜索指南](https://www.meilisearch.com/docs/capabilities/hybrid_search/getting_started)所述），请改为把 `MEILISEARCH_EMBEDDER` 设置为其名称。Laravel 随后会使用该嵌入器搜索，而不会修改它的设置：

```ini
MEILISEARCH_EMBEDDER=posts
```

<a name="keeping-the-index-in-sync"></a>
## 保持索引同步

每当应用对可搜索模型调用 `create!`、`update!`、`delete` 或 `destroy` 时，Laravel 会在写入的[数据库事务](/rust/docs/database#transactions)提交后同步该行。如果事务回滚，则不会同步任何内容。

Typesense 和 Turbopuffer 会在同步写入返回时立即反映该写入。Meilisearch 在后台异步应用写入，因此新增或更新的文章在写入完成后可能需要片刻才会出现在搜索结果中。

每次同步都会通过 [`indexed`](#choosing-which-rows-are-searchable) 重新读取该行。如果 `indexed` 仍返回该行，Laravel 就把它的标记字段发送到索引。如果不返回（例如文章被取消发布或删除），Laravel 会把该行从索引中移除。

只有更新改动了标记字段或主键时才会同步，因此更新浏览量之类的未标记列会跳过同步。定义了 `indexed` 或 `embedding_input` 的模型会在每次更新时同步，因为 Laravel 无法判断这些方法检查了哪些列。要改为控制哪些列的变更触发同步，请覆盖 `needs_reindex`：

```rust
use laravel::model::Changes;
use laravel::search::Searchable;

impl Searchable for Post {
    fn needs_reindex(&self, changes: &Changes<Self>) -> bool {
        changes.has(Post::title) || changes.has(Post::author_id)
    }
}
```

如果搜索引擎在同步期间失败（例如搜索服务无法访问），数据库写入仍然会成功，因为该行已经保存。Laravel 不会让写入失败，而是[报告](/rust/docs/errors#reporting-errors)同步错误，并带上模型名称和键，`create!`、`update!`、`delete` 或外层事务则照常返回。要在短暂故障期间自动重试，请启用[队列同步](#queueing-syncs)。服务恢复后，把受影响的行传给 `search::sync`，或运行 `search:import` 重新同步该表。由于你是直接调用 `search::sync`，它会把同步错误返回给调用方。

`database` 引擎直接查询表，没有单独的索引需要同步，唯一的例外是[声明了嵌入](#embedding-your-models)的模型的嵌入。

<a name="queueing-syncs"></a>
### 队列同步

默认情况下，Laravel 会在模型写入返回之前同步索引。在生产环境中，请设置 `SEARCH_QUEUE=true`，让同步在你的[队列](/rust/docs/queues)上运行，这样缓慢的搜索服务就不会拖慢 Web 请求：

```ini
SEARCH_QUEUE=true
```

当编辑在一分钟内多次保存文章时，索引只需要最终版本。Laravel 会对单行同步进行[防抖](/rust/docs/queues#debounced-jobs)，让任务先等待 5 秒以接收后续编辑（最长等待 1 分钟）再运行。如果搜索服务暂时不可用，队列同步最多重试 10 次，退避间隔为 1 秒、5 秒和 30 秒，之后会带着指明模型和键的错误进入失败任务表（例如 ``syncing `Post` 42: ...``）。

每个单行同步还会在默认[缓存](/rust/docs/cache)存储中获取该行的锁，防止较旧、较慢的同步覆盖较新的同步。如果队列同步发现该行已被锁定，它会释放回队列并等待一秒，这算作 10 次尝试中的一次。由于防抖和行锁都存放在缓存中，请在生产环境使用 `database` 或 `redis` 这样的共享缓存存储。

要调整防抖窗口，请创建 `src/config/search.rs` [配置文件](/rust/docs/configuration#config-files)，并在 `src/config/mod.rs` 中注册它：

```rust
// src/config/search.rs
use laravel::config::search::Search;
use laravel::config::{self, Env};
use laravel::time::ToSpan;

#[config::section]
fn search(env: &Env) -> Search {
    Search {
        debounce_for: 10.seconds().into(),
        max_wait: 2.minutes().into(),
        ..Search::from_env(env)
    }
}
```

<a name="writes-that-skip-model-events"></a>
### 跳过模型事件的写入

`Post::query().filter(..).update()`、`insert` 和 `upsert` 等批量查询操作不会分发[模型事件](/rust/docs/models#events)，因此 Laravel 不会自动同步它们。执行批量写入后，请把同一个查询传给 `search::sync`：

```rust
use laravel::search;

Post::query()
    .filter(Post::author_id.eq(author.id))
    .update()
    .published(false)
    .await?;

search::sync(Post::query().filter(Post::author_id.eq(author.id))).await?;
```

`search::sync` 接受模型查询、单个模型（例如 `&post`）或模型列表。它会提取这些模型的主键，通过 [`indexed`](#choosing-which-rows-are-searchable) 以 500 行为一块重新查询数据库，更新插入仍然匹配的行，并移除已不存在或不再匹配 `indexed` 的键。当 `SEARCH_QUEUE=true` 时，它会每 500 行分发一个队列任务，且不做防抖。

当你已经拥有要移除的记录 ID 时，`Post::destroy(ids).await?` 会删除它们并自动同步索引。对于基于查询的批量删除，`search::sync` 无法看到已经被删除的行，因此请先加载文章，执行删除，再把它们传给 `search::sync` 以从索引中移除：

```rust
use laravel::search;

let posts = Post::query().filter(Post::author_id.eq(author.id));
let deleted = posts.get().await?;

posts.delete().await?;

search::sync(&deleted).await?;
```

<a name="pausing-syncing"></a>
### 暂停同步

当你需要写入许多行、又不想逐一同步时（例如在之后会导入整张表的填充器中），请把写入包装在 `search::without_syncing` 中：

```rust
use laravel::search;

search::without_syncing(async || {
    // 创建文章……
    Ok(())
})
.await?;
```

其他模型事件监听器在 `without_syncing` 内部仍会继续运行。在闭包内显式调用 `search::sync` 仍会同步你传给它的行。在[数据库事务](/rust/docs/database#transactions)内执行的写入即使事务提交也不会同步，无论 `without_syncing` 包裹着事务，还是运行在事务内部。

在暂停同步的填充器之后，或者在使用批量 `insert` 插入行的填充器之后，请运行 `search:import`，让索引包含新的文章：

```shell
laravel db:seed
laravel search:import Post
```

<a name="importing-and-flushing"></a>
### 导入与清空

当你把已有模型设为可搜索或更改它的标记时，请运行 `search:import`，以 500 行为一块更新插入 `indexed` 返回的每一行，并就地更新已有文档。当 `SEARCH_QUEUE=true` 时，Laravel 改为每 500 行排队一个任务。请传入模型的结构体名称或索引名称（带不带 `SEARCH_PREFIX` 都可以）：

```shell
laravel search:import Post
```

要在导入前清空索引（例如移除不再匹配 `indexed` 的过期文档），请传入 `--fresh`。要在不重新导入的情况下移除模型索引中的每个文档，请运行 `search:flush`：

```shell
laravel search:import Post --fresh
laravel search:flush Post
```

对于[声明了嵌入](#embedding-your-models)的模型，`search:import` 还会为每一行重新生成嵌入（包括在 `database` 引擎上，它会填充 `embedding` 列）。在切换嵌入模型或更改模型嵌入的文本之后，请运行它。由于 Laravel 以 100 行为一批调用你的嵌入服务，导入大表可能需要一段时间。

<a name="custom-engines"></a>
## 自定义引擎

如果你想使用 Laravel 未内置的搜索服务（例如 Algolia），请为你自己的类型实现 `search::Engine`。引擎负责存储 Laravel 发送的文档，并用匹配行的键回答搜索。Laravel 会在调用引擎之前根据你的标记验证筛选和排序，然后为返回的键加载模型：

```rust
use laravel::search::{Document, Engine, Hits, Index, Search};
use serde_json::Value;

pub struct Algolia {
    pub app_id: String,
}

impl Engine for Algolia {
    async fn upsert(
        &self,
        index: &Index,
        documents: &[Document],
    ) -> laravel::Result<()> {
        // 把文档发送到 Algolia……
        todo!()
    }

    async fn delete(&self, index: &Index, keys: &[Value]) -> laravel::Result<()> {
        // 移除这些键对应的文档……
        todo!()
    }

    async fn search(&self, index: &Index, search: &Search) -> laravel::Result<Hits> {
        // 搜索 Algolia 并返回找到的键……
        todo!()
    }

    async fn flush(&self, index: &Index) -> laravel::Result<()> {
        // 移除每个文档……
        todo!()
    }

    async fn sync_index(&self, index: &Index) -> laravel::Result<()> {
        // 在索引缺失时创建它，并发送它的设置……
        todo!()
    }

    async fn delete_index(&self, name: &str) -> laravel::Result<bool> {
        // 删除索引，并返回它之前是否存在……
        todo!()
    }
}
```

接下来，在 `src/config/search.rs` 中使用 `EngineConfig::custom` 选择该引擎，并附加你的设置结构体：

```rust
// src/config/search.rs
use laravel::config::search::{EngineConfig, Search};
use laravel::config::{self, Env};

#[derive(Debug)]
pub struct AlgoliaSettings {
    pub app_id: String,
}

#[config::section]
fn search(env: &Env) -> Search {
    let settings = AlgoliaSettings {
        app_id: env.get("ALGOLIA_APP_ID").unwrap_or_default(),
    };

    Search {
        engine: EngineConfig::custom("algolia").settings(settings).into(),
        ..Search::from_env(env)
    }
}
```

最后，在 `src/app.rs` 中以相同名称注册引擎工厂。Laravel 会在第一次搜索或同步时调用该工厂，并通过 `definition.settings` 传入你的设置：

```rust
// src/app.rs
Application::configure()
    .with_services(|app| {
        app.search().extend("algolia", async |_app, definition| {
            let settings = definition.settings::<AlgoliaSettings>()?;

            Ok(Algolia {
                app_id: settings.app_id.clone(),
            })
        });
    })
```

扩展包也可以在其[服务提供者](/rust/docs/packages#service-providers)的 `register` 方法中注册自定义引擎。如果 `SEARCH_ENGINE` 指定的引擎没有任何代码注册，应用会启动失败，并在错误中指明该引擎。

<a name="testing"></a>
## 测试

大多数针对可搜索模型的测试都应在 `database` 引擎上运行。新应用会在 `src/testing.rs` 中固定 `SEARCH_ENGINE=database`，因此即使 `.env` 为开发环境选择了 Meilisearch，测试也会使用它。`database` 引擎直接搜索你的测试数据库，因此创建一篇文章并搜索它的测试不需要搜索服务，也无需在你常用的[测试数据库](/rust/docs/testing#refreshing-the-database)之外做任何设置：

```rust
use laravel::model::create;
use laravel::testing::prelude::*;

#[laravel::test]
async fn the_search_page_finds_published_posts(
    app: Application,
) -> laravel::Result<()> {
    create!(Post { title: "Rust tips", published: true }).await?;
    create!(Post { title: "Rust drafts", published: false }).await?;

    app.get("/posts?q=rust")
        .await
        .assert_ok()
        .assert_json(json!({ "data": [{ "title": "Rust tips" }] }));

    Ok(())
}
```

[声明了嵌入](#embedding-your-models)的模型每次同步都会调用你的嵌入器，即使在 `database` 引擎上也是如此，因此这类测试会调用你的嵌入服务。当测试不关心搜索时（例如测试文章编辑表单），请改为在 `discard` 引擎上运行。`discard` 引擎不索引任何内容、找不到任何结果，也从不调用你的嵌入器。要为所有测试使用它，请修改 `src/testing.rs` 中的 `SEARCH_ENGINE` 覆盖值：

```rust
// src/testing.rs
.with_envs([
    // ...
    ("SEARCH_ENGINE", "discard"),
])
```

<a name="testing-against-a-dedicated-engine"></a>
#### 针对专用引擎进行测试

引擎特有的行为（例如 Typesense 的拼写容错）只有在对接真实服务时才会体现出来。请把这类测试放在单独的文件中，例如 `tests/search_engines.rs`，并把它们标记为 `#[ignore]`。用 `with_envs` 覆盖 `SEARCH_ENGINE`，并设置专用的 `SEARCH_PREFIX`（例如 `test_blog_`），这样删除测试索引时永远不会碰到你的开发索引：

```rust
// tests/search_engines.rs
use laravel::model::create;
use laravel::testing::prelude::*;

fn app_on_typesense() -> Application {
    app::testing::configure()
        .with_envs([
            ("SEARCH_ENGINE", "typesense"),
            ("SEARCH_PREFIX", "test_blog_"),
        ])
        .create()
}

#[laravel::test(app = app_on_typesense)]
#[ignore = "needs Typesense"]
async fn typesense_tolerates_typos(app: Application) -> laravel::Result<()> {
    app.command("search:index Post").await.assert_successful();
    let post = create!(Post { title: "Carbonara at home" }).await?;

    let found = Post::search("carbonra").keys().await;
    app.command("search:delete-index Post").await.assert_successful();

    assert_eq!(found?, [post.id]);

    Ok(())
}
```

要只运行这一组测试，请传入 `--ignored`；再加上 `--test search_engines` 可以只运行该文件中的测试：

```shell
cargo test -- --ignored

cargo test --test search_engines -- --ignored
```

> [!NOTE]
> 在 MySQL 和 MariaDB 上，全文搜索看不到未提交事务中写入的行。由于使用 [`refresh_database`](/rust/docs/testing#refreshing-the-database) 的测试会回滚而不提交，在 MySQL 或 MariaDB 上运行的测试找不到 `full_text` 匹配项。请在 PostgreSQL 上测试它们。
