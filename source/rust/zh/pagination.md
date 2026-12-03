# 数据库：分页

- [简介](#introduction)
- [基本用法](#basic-usage)
    - [分页查询结果](#paginating-query-results)
    - [分页模型](#paginating-models)
    - [游标分页](#cursor-pagination)
    - [分页器方法](#paginator-methods)
    - [自定义分页 URL](#customizing-pagination-urls)
    - [同一页面上的多个分页器](#multiple-paginators-per-page)
    - [获取指定页](#fetching-a-specific-page)
    - [手动创建分页器](#manually-creating-a-paginator)
- [显示分页结果](#displaying-pagination-results)
    - [将结果转换为 JSON](#converting-results-to-json)
    - [在视图中渲染链接](#rendering-links-in-views)
    - [使用 Inertia 渲染链接](#rendering-links-with-inertia)
    - [无限滚动](#infinite-scroll)

<a name="introduction"></a>
## 简介

随着应用不断增长，在单个响应中返回整张数据库表很快就会变得不切实际。Laravel 的分页器直接与[查询构建器](/rust/docs/queries)和[模型](/rust/docs/models)集成，无需任何额外配置。它从请求的 `page` 查询参数读取当前页码，只获取该页的行，并生成指向相邻页面的链接。你可以直接从 API 处理器返回分页器、把它传给 Inertia 页面，或者在视图中渲染它的链接。

<a name="basic-usage"></a>
## 基本用法

<a name="paginating-query-results"></a>
### 分页查询结果

要对查询分页，调用 `paginate` 并传入每页的条目数。Laravel 会根据请求的 `page` 查询参数计算 limit 和 offset。请始终包含显式的 `order_by` 子句，以保证各次请求之间行稳定地落在同一页。例如，下面这个处理器每页返回 15 个订阅者，以 JSON 格式输出：

```rust
use laravel::db;
use laravel::pagination::Paginator;
use laravel::prelude::*;
use serde::Serialize;

#[derive(db::FromRow, Serialize)]
pub struct Subscriber {
    id: i64,
    email: String,
}

pub async fn index() -> laravel::Result<Json<Paginator<Subscriber>>> {
    let subscribers = db::table("subscribers")
        .order_by("email")
        .paginate::<Subscriber>(15)
        .await?;

    Ok(Json(subscribers))
}
```

除了把 `Paginator` 作为 JSON 返回或传给视图，你还可以在 Rust 中直接检查分页器，访问当前页的记录、总数和导航 URL（完整列表见[分页器方法](#paginator-methods)）：

```rust
let subscribers = db::table("subscribers").order_by("email").paginate::<Subscriber>(15).await?;

for subscriber in subscribers.items() {
    println!("{}", subscriber.email);
}

let page = subscribers.current_page();
let total = subscribers.total();
let next_url = subscribers.next_page_url();
```

由于 `paginate` 需要计算总页数，它会再执行一条查询来统计所有匹配的行。如果你的 UI 只需要「Previous」和「Next」链接，请改用 `simple_paginate`。它会跳过大表上的计数查询，并返回 `SimplePaginator`：

```rust
let subscribers = db::table("subscribers")
    .order_by("id")
    .simple_paginate::<Subscriber>(15)
    .await?;
```

<a name="paginating-models"></a>
### 分页模型

你也可以直接对模型查询分页，而无需指定行类型，因为查询本身已经带有模型类型：

```rust
use laravel::model::model;
use laravel::pagination::Paginator;
use laravel::prelude::*;
use laravel::time::Timestamp;

#[model]
pub struct Post {
    pub id: i64,
    pub title: String,
    pub published: bool,
    pub created_at: Timestamp,
}

pub async fn index() -> laravel::Result<Json<Paginator<Post>>> {
    let posts = Post::query()
        .filter(Post::published.eq(true))
        .order_by(Post::created_at.desc())
        .paginate(15)
        .await?;

    Ok(Json(posts))
}
```

分页的模型查询会像 `get` 一样预加载传给 [`with`](/rust/docs/model-relationships) 的关联。如果你想在返回分页器之前转换每个模型，比如转换成更精简的响应结构体，请调用 `map`：

```rust
#[derive(Serialize)]
pub struct PostSummary {
    id: i64,
    title: String,
}

let posts = Post::query()
    .order_by(Post::id.desc())
    .paginate(15)
    .await?
    .map(|post| PostSummary { id: post.id, title: post.title });
```

<a name="cursor-pagination"></a>
### 游标分页

基于偏移量的分页（`paginate` 和 `simple_paginate`）使用 SQL 的 `OFFSET` 子句跳过行。在较深的页面上，数据库仍然必须扫描并丢弃每一个被跳过的行；而且如果在用户翻页期间插入了新记录，行会向下移动，可能在相邻页面中重复出现。

`cursor_paginate` 把最后一行的排序列值编码进一个不透明的 `cursor` 查询参数，让下一个请求直接从该行之后继续，从而同时避免这两个问题。它返回一个 `CursorPaginator`：

```rust
let posts = Post::query()
    .order_by(Post::created_at.desc())
    .order_by(Post::id.desc())
    .cursor_paginate(15)
    .await?;
```

例如，在第 500 页，`paginate` 会迫使数据库扫描并丢弃 7,485 行：

```sql
SELECT * FROM posts ORDER BY created_at DESC, id DESC LIMIT 15 OFFSET 7485
```

相比之下，`cursor_paginate` 直接查询上一页游标之后的行，从而利用排序列上的索引。它会多取一行，以判断是否还有下一页：

```sql
SELECT * FROM posts
WHERE created_at < ? OR (created_at = ? AND id < ?)
ORDER BY created_at DESC, id DESC
LIMIT 16
```

我们推荐对信息流、无限滚动和大表使用游标分页。由于游标分页只提供上一页和下一页链接，当你的 UI 需要带页码的链接时，请使用 `paginate`。

请按能唯一标识每一行的列组合排序，例如时间戳加上主键。没有 `order_by` 的模型查询默认按主键排序。用于排序的列必须是非空列，并且 `db::table` 查询必须选出这些列，以便分页器能从最后一行构造游标。

<a name="paginator-methods"></a>
### 分页器方法

每个分页器（`Paginator`、`SimplePaginator` 和 `CursorPaginator`）都提供以下方法：

| 方法 | 说明 |
| --- | --- |
| `items()`, `into_items()` | 返回当前页条目的切片（`&[T]`）或拥有所有权的 `Vec<T>`。 |
| `per_page()` | 返回每页的条目数。 |
| `has_more_pages()` | 返回当前页之后是否还有页面。 |
| `previous_page_url()`, `next_page_url()` | 返回上一页或下一页的 URL，处于两端时返回 `None`。 |
| `map(f)` | 使用闭包 `f` 转换当前页的每个条目。 |
| `with_query_string()`, `appends(query)`, `with_path(path)` | 自定义生成的分页 URL。 |

基于偏移量的分页器（`Paginator` 和 `SimplePaginator`）还提供：

| 方法 | 说明 |
| --- | --- |
| `current_page()` | 返回当前页码（从 1 开始）。 |
| `url(page)` | 生成指定页码的 URL。 |

`Paginator`（由 `paginate` 返回）还会基于总行数提供以下方法：

| 方法 | 说明 |
| --- | --- |
| `total()` | 返回所有页中匹配行的总数。 |
| `last_page()` | 返回最后一页的页码。 |
| `on_each_side(count)` | 设置 `links` 中当前页两侧各显示多少个页码链接。 |

`CursorPaginator`（由 `cursor_paginate` 返回）还提供游标辅助方法：

| 方法 | 说明 |
| --- | --- |
| `previous_cursor()`, `next_cursor()` | 返回上一页或下一页的编码后游标，处于两端时返回 `None`。 |
| `on_first_page()` | 返回当前页是否为第一页。 |

<a name="customizing-pagination-urls"></a>
### 自定义分页 URL

默认情况下，分页 URL 继承当前请求路径，只附加 `page` 参数，例如 `https://example.com/users?page=2`。其他查询参数会被丢弃，因此跳转到第 2 页会丢掉当前生效的搜索或排序筛选条件。调用 `with_query_string` 可以保留整个查询字符串：

```rust
let users = User::query().order_by(User::name).paginate(15).await?.with_query_string();
```

如果只想保留特定参数，请把它们传给 `appends`。它接受键值对（如 `[("view", "grid")]`）或可序列化的结构体（如你的查询筛选条件），并忽略值为 `None` 的字段。使用 [`#[laravel::query]`](/rust/docs/requests#query-string-input) 可以确保像 `?sort=bogus` 这样的无效书签参数被忽略，而不是让页面出错：

```rust
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use serde::Serialize;

#[laravel::query]
#[derive(Serialize)]
pub struct Filters {
    #[validate(max_length(100))]
    search: Option<String>,
    #[validate(one_of("name", "newest"))]
    sort: Option<String>,
}

pub async fn index(Query(filters): Query<Filters>) -> laravel::Result<Page> {
    let users = User::query()
        .filter(filters.search.as_ref().map(|term| User::name.contains(term)))
        .order_by(User::name)
        .paginate(15)
        .await?
        .appends(&filters);

    Ok(inertia::render("Users/Index", props! { users }))
}
```

要从其他路径构建页面 URL，例如 `https://example.com/admin/users?page=2`，请调用 `with_path`：

```rust
let users = User::query().order_by(User::name).paginate(15).await?.with_path("/admin/users");
```

<a name="multiple-paginators-per-page"></a>
### 同一页面上的多个分页器

在同一页面上渲染多个分页列表时，用 `page_name`（游标分页则用 `cursor_name`）为每个分页器指定不同的查询参数，并调用 `with_query_string`，这样对其中一个列表分页时会保留另一个列表的位置：

```rust
let users = User::query()
    .order_by(User::name)
    .paginate(15)
    .page_name("users")
    .await?
    .with_query_string();

let posts = Post::query()
    .order_by(Post::id.desc())
    .paginate(15)
    .page_name("posts")
    .await?
    .with_query_string();
```

<a name="fetching-a-specific-page"></a>
### 获取指定页

默认情况下，分页器从请求的查询字符串中读取页码或游标。当页码来自其他地方（例如 JSON 请求体）时，用 `page`（游标分页用 `cursor`）显式传入。两者都接受 `Option`，传入 `None` 时会回退到请求的查询字符串：

```rust
use laravel::pagination::Paginator;
use laravel::prelude::*;

#[laravel::input]
pub struct Search {
    page: Option<u64>,
}

pub async fn search(Json(search): Json<Search>) -> laravel::Result<Json<Paginator<User>>> {
    let users = User::query().order_by(User::id).paginate(15).page(search.page).await?;

    Ok(Json(users))
}
```

<a name="manually-creating-a-paginator"></a>
### 手动创建分页器

有时条目来自查询构建器之外的来源，例如原生 SQL 或外部 API。你可以自行获取一页条目，然后用该页的条目、总数、每页大小和当前页码构造 `Paginator`。`pagination::current_page` 会从请求的查询字符串读取当前页码：

```rust
use laravel::db;
use laravel::pagination::{self, Paginator};
use laravel::prelude::*;

pub async fn index() -> laravel::Result<Json<Paginator<Subscriber>>> {
    let page = pagination::current_page();

    let offset = (page - 1) * 15;

    let subscribers = db::query!(
        "SELECT id, email FROM subscribers ORDER BY id LIMIT 15 OFFSET {offset}"
    )
        .select_as::<Subscriber>()
        .await?;

    let total = db::query!("SELECT COUNT(*) FROM subscribers")
        .scalar::<i64>()
        .await?
        .unwrap_or(0);

    Ok(Json(Paginator::new(subscribers, total as u64, 15, page)))
}
```

<a name="displaying-pagination-results"></a>
## 显示分页结果

<a name="converting-results-to-json"></a>
### 将结果转换为 JSON

分页器实现了 `Serialize`，会把条目编码在 `data` 下，并附带分页元数据和 URL。直接用 `Json` 返回分页器即可；`paginate(15)` 的第 2 页序列化结果如下：

```json
{
    "current_page": 2,
    "data": [{ "id": 16, "name": "Taylor" }],
    "first_page_url": "https://example.com/users?page=1",
    "from": 16,
    "last_page": 3,
    "last_page_url": "https://example.com/users?page=3",
    "links": [
        { "url": "https://example.com/users?page=1", "label": "&laquo; Previous", "page": 1, "active": false },
        { "url": "https://example.com/users?page=1", "label": "1", "page": 1, "active": false },
        { "url": "https://example.com/users?page=2", "label": "2", "page": 2, "active": true },
        { "url": "https://example.com/users?page=3", "label": "3", "page": 3, "active": false },
        { "url": "https://example.com/users?page=3", "label": "Next &raquo;", "page": 3, "active": false }
    ],
    "next_page_url": "https://example.com/users?page=3",
    "path": "https://example.com/users",
    "per_page": 15,
    "prev_page_url": "https://example.com/users?page=1",
    "to": 30,
    "total": 45
}
```

当页数很多时，`links` 会包含前两页、当前页两侧各三页以及最后两页，并在被省略的间隔处插入 `{ "url": null, "label": "...", "active": false }` 条目。可以在分页器上调用 `on_each_side` 来调整当前页两侧显示的页数：

```rust
let users = User::query()
    .order_by(User::name)
    .paginate(15)
    .await?
    .on_each_side(1);
```

例如，在共 20 页中的第 10 页，使用 `on_each_side(1)` 时，`links` 数组会为 `1`、`2`、`...`、`9`、`10`、`11`、`...`、`19` 和 `20` 生成条目：

```json
[
    { "url": "https://example.com/users?page=9", "label": "&laquo; Previous", "page": 9, "active": false },
    { "url": "https://example.com/users?page=1", "label": "1", "page": 1, "active": false },
    { "url": "https://example.com/users?page=2", "label": "2", "page": 2, "active": false },
    { "url": null, "label": "...", "active": false },
    { "url": "https://example.com/users?page=9", "label": "9", "page": 9, "active": false },
    { "url": "https://example.com/users?page=10", "label": "10", "page": 10, "active": true },
    { "url": "https://example.com/users?page=11", "label": "11", "page": 11, "active": false },
    { "url": null, "label": "...", "active": false },
    { "url": "https://example.com/users?page=19", "label": "19", "page": 19, "active": false },
    { "url": "https://example.com/users?page=20", "label": "20", "page": 20, "active": false },
    { "url": "https://example.com/users?page=11", "label": "Next &raquo;", "page": 11, "active": false }
]
```

`SimplePaginator` 的 JSON 输出中不包含 `last_page`、`last_page_url`、`links` 和 `total`。`CursorPaginator` 会序列化 `data`、`path`、`per_page`、`next_cursor`、`next_page_url`、`prev_cursor` 和 `prev_page_url`。

<a name="rendering-links-in-views"></a>
### 在视图中渲染链接

在[视图](/rust/docs/views)中，把分页器放进模板数据（如 `data! { users }`），然后遍历它的 `links` 数组。给每个标签加上 `safe` 过滤器，好让「Previous」和「Next」中的 HTML 实体正确渲染：

```html
<nav>
    {% for link in users.links %}
        {% if link.url %}
            <a
                href="{{ link.url }}"
                {% if link.active %}aria-current="page"{% endif %}
            >{{ link.label | safe }}</a>
        {% else %}
            <span>{{ link.label | safe }}</span>
        {% endif %}
    {% endfor %}
</nav>
```

当多个视图都要渲染分页链接时，可以把这段标记提取成[模板宏](/rust/docs/templates#components-with-macros)：

```html
<!-- resources/views/components/pagination.html -->

{% macro pagination(paginator) %}
    <nav>
        {% for link in paginator.links %}
            {% if link.url %}
                <a
                    href="{{ link.url }}"
                    {% if link.active %}aria-current="page"{% endif %}
                >{{ link.label | safe }}</a>
            {% else %}
                <span>{{ link.label | safe }}</span>
            {% endif %}
        {% endfor %}
    </nav>
{% endmacro %}
```

然后从任意视图导入并调用该宏：

```html
{% from "components.pagination" import pagination %}

{{ pagination(users) }}
```

<a name="rendering-links-with-inertia"></a>
### 使用 Inertia 渲染链接

把分页器作为 prop 传入（如 `props! { users }`），并用 Inertia 的 `Link` 组件渲染它的 `links`。「Previous」和「Next」标签包含 HTML 实体，因此要把标签作为 HTML 渲染：

```tsx
import { Link } from '@inertiajs/react';

export default function Index({ users }) {
    return (
        <nav>
            {users.links.map((link, index) =>
                link.url ? (
                    <Link
                        key={index}
                        href={link.url}
                        className={link.active ? 'font-bold' : ''}
                        dangerouslySetInnerHTML={{ __html: link.label }}
                    />
                ) : (
                    <span key={index} dangerouslySetInnerHTML={{ __html: link.label }} />
                ),
            )}
        </nav>
    );
}
```

如果你在多个页面上渲染分页链接，请把它提取成可复用组件（如 `<Pagination links={users.links} />`），让分页标记和样式集中在一处。

<a name="infinite-scroll"></a>
### 无限滚动

信息流通常更适合呈现为一条随用户滚动而不断增长的长列表，而不是带页码的分页。Inertia 的 `<InfiniteScroll>` 组件会在用户接近列表末尾时加载下一页。通过 `inertia::scroll_with` 传入分页器，它接受一个用于获取该页的回调：

```rust
use laravel::inertia::{self, Page, props};

pub async fn index() -> Page {
    inertia::render("Posts/Index", props! {
        posts => inertia::scroll_with(async || {
            Post::query().order_by(Post::id.desc()).cursor_paginate(15).await
        }),
        authors => inertia::lazy(async || User::query().order_by(User::name).get().await),
    })
}
```

为了加载下一页，该组件只会请求 `posts` 这一个 prop。由于 Inertia 只对请求的 prop 求值 prop 闭包，滚动请求会执行 posts 查询，同时跳过 authors 查询。

`inertia::scroll(posts)` 用于包装已经获取好的分页器。由于立即求值的 prop 会在 Inertia 检查请求了哪些 prop 之前运行，当页面还包含其他 prop 时，请优先使用 `scroll_with`。

在页面上，用 `<InfiniteScroll>` 包裹条目，把 `data` 设为该 prop 的名称，还可以选择传入 `loading` prop，在获取下一页时渲染加载指示器：

```tsx
import { InfiniteScroll } from '@inertiajs/react';

export default function Index({ posts }) {
    return (
        <InfiniteScroll data="posts" loading={() => <div>Loading more posts...</div>}>
            {posts.data.map((post) => (
                <article key={post.id}>{post.title}</article>
            ))}
        </InfiniteScroll>
    );
}
```

如果你更喜欢「Load more」按钮而不是自动滚动，请加上 `manual` prop，并传入一个 `next` 渲染函数，它会收到 `loading`、`fetch` 和 `hasMore`：

```tsx
import { InfiniteScroll } from '@inertiajs/react';

export default function Index({ posts }) {
    return (
        <InfiniteScroll
            data="posts"
            manual
            next={({ loading, fetch, hasMore }) =>
                hasMore ? (
                    <button onClick={fetch} disabled={loading}>
                        {loading ? 'Loading...' : 'Load more'}
                    </button>
                ) : null
            }
        >
            {posts.data.map((post) => (
                <article key={post.id}>{post.title}</article>
            ))}
        </InfiniteScroll>
    );
}
```

关于反向滚动、滚动缓冲区和表格布局等更多选项，请参阅 [Inertia 的无限滚动文档](https://inertiajs.com/docs/v3/data-props/infinite-scroll)。
