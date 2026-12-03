# 数据库：分页

- [简介](#introduction)
- [基本用法](#basic-usage)
    - [对查询结果分页](#paginating-query-results)
    - [对模型分页](#paginating-models)
    - [游标分页](#cursor-pagination)
    - [分页器方法](#paginator-methods)
    - [自定义分页 URL](#customizing-pagination-urls)
    - [每页多个分页器](#multiple-paginators-per-page)
    - [获取指定页](#fetching-a-specific-page)
    - [手动创建分页器](#manually-creating-a-paginator)
- [显示分页结果](#displaying-pagination-results)
    - [将结果转换为 JSON](#converting-results-to-json)
    - [在视图中渲染链接](#rendering-links-in-views)
    - [使用 Inertia 渲染链接](#rendering-links-with-inertia)
    - [无限滚动](#infinite-scroll)

<a name="introduction"></a>
## 简介

随着应用增长，在单个响应中返回整张数据库表很快会变得不切实际。Laravel 的分页器无需额外配置即可与[查询构建器](/go/docs/queries)和[模型](/go/docs/models)配合工作。在处理器中，`r.Page` 从请求的 `page` 查询参数读取当前页，查询的 `Paginate` 方法只获取该页的行，并构建指向相邻页面的链接。你可以把分页器作为 JSON 从 API 处理器返回，传给 [Inertia](/go/docs/inertia) 页面，或在[视图](/go/docs/views)中渲染它的链接。

<a name="basic-usage"></a>
## 基本用法

<a name="paginating-query-results"></a>
### 对查询结果分页

要对查询分页，请用请求和你想要的页调用 `Paginate`，并在方括号中给出每一行的类型。`r.Page(15)` 从请求的 `page` 查询参数读取页码，并在每页放置 15 行。请始终对查询排序，这样每一行在每次请求中都落在同一页上。例如，这个处理器以 JSON 形式每页返回 15 个订阅者：

```go
package subscribers

import (
	"go.laravel.com/db"
	"go.laravel.com/web"
)

type Subscriber struct {
	ID    int64  `json:"id"`
	Email string `json:"email"`
}

func Index(r *web.Request) *web.Response {
	subscribers, err := db.Table("subscribers").OrderBy("email").Paginate[Subscriber](r, r.Page(15))
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(subscribers)
}
```

`Paginate` 返回 `*pagination.Paginator[Subscriber]`。除了以 JSON 形式返回分页器或把它传给视图之外，你还可以在处理器中调用它的方法，读取当前页的行、总数以及导航 URL（完整列表请查看[分页器方法](#paginator-methods)）：

```go
for _, subscriber := range subscribers.Items() {
	fmt.Println(subscriber.Email)
}

page := subscribers.CurrentPage()
total := subscribers.Total()
nextURL := subscribers.NextPageURL()
```

由于 `Paginate` 需要报告共有多少页，它会执行第二条查询来统计所有匹配的行。如果你的页面只显示「上一页」和「下一页」链接，请改用 `SimplePaginate`。它会跳过在大表上的计数查询，并返回 `SimplePaginator`：

```go
subscribers, err := db.Table("subscribers").OrderBy("id").SimplePaginate[Subscriber](r, r.Page(15))
```

<a name="paginating-models"></a>
### 对模型分页

你也可以对模型查询分页。模型查询的每一行已经是模型，因此 `Paginate` 不需要方括号。例如，这个处理器使用[模型指南](/go/docs/models)中的 `Post` 模型，按最新优先列出已发布的文章：

```go
package posts

import (
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
)

func Index(r *web.Request) *web.Response {
	posts, err := model.Query[models.Post]().
		WhereNotNull("published_at").
		Latest("published_at").
		Paginate(r, r.Page(15))
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(posts)
}
```

分页的模型查询会像 `Get` 一样预加载传给 [`With`](/go/docs/model-relationships#eager-loading) 的所有关联。如果你想在返回分页器之前转换每个模型，例如转换为更小的响应结构体，请调用 `Map`。它返回一个新的分页器，每一项都被你的函数返回值替换，并保留页码和链接：

```go
type PostSummary struct {
	ID    int64  `json:"id"`
	Title string `json:"title"`
}

summaries := posts.Map(func(post models.Post) PostSummary {
	return PostSummary{ID: post.ID, Title: post.Title}
})
```

<a name="cursor-pagination"></a>
### 游标分页

`Paginate` 和 `SimplePaginate` 使用 SQL 的 `offset` 子句跳过行。在较深的页面上，数据库仍然必须读取并丢弃每个被跳过的行；而且如果在用户翻页时插入了新记录，行会向下移动，可能在相邻页面中重复出现。

`CursorPaginate` 把当前页最后一行的排序列值编码为不透明的 `cursor` 查询参数，从而同时避免这两个问题，下一次请求直接从该行之后继续。在处理器中，`r.Page` 从请求读取该游标。`CursorPaginate` 返回 `CursorPaginator`：

```go
posts, err := model.Query[models.Post]().
	Latest("created_at").
	Latest("id").
	CursorPaginate(r, r.Page(15))
```

例如，在第 500 页，`Paginate` 要求数据库读取并丢弃 7,485 行：

```sql
select * from posts order by created_at desc, id desc limit 15 offset 7485
```

相比之下，`CursorPaginate` 请求上一页游标之后的行，排序列上的索引可以直接找到它们。它会多读一行，以判断是否还有下一页：

```sql
select * from posts
where (created_at < ? or (created_at = ? and (id < ?)))
order by created_at desc, id desc
limit 16
```

我们推荐对信息流、无限滚动和大表使用游标分页。由于游标分页器只链接到上一页和下一页，当你的页面显示带页码的链接时，请使用 `Paginate`。

请按能唯一标识每一行的列组合排序，例如时间戳后跟 ID。没有排序的查询按 `id` 分页。用于排序的列不能保存 `NULL`。

<a name="paginator-methods"></a>
### 分页器方法

每个分页器（`Paginator`、`SimplePaginator` 和 `CursorPaginator`）都提供这些方法：

| 方法 | 说明 |
| --- | --- |
| `Items()` | 返回当前页的条目。 |
| `PerPage()` | 返回每页的条目数。 |
| `HasMorePages()` | 返回当前页之后是否还有一页。 |
| `PreviousPageURL()`、`NextPageURL()` | 返回上一页或下一页的 URL，在两端时返回 `""`。 |
| `Map(fn)` | 返回一个新的分页器，当前页的每个条目都被 `fn` 的返回值替换。 |
| `WithQueryString()`、`Appends(values)`、`WithPath(path)` | 返回一个使用自定义分页 URL 的新分页器。 |

基于偏移量的分页器（`Paginator` 和 `SimplePaginator`）还提供：

| 方法 | 说明 |
| --- | --- |
| `CurrentPage()` | 返回当前页码，从 1 开始。 |
| `URL(page)` | 返回指定页码的 URL。 |

`Paginator`（由 `Paginate` 返回）根据总行数添加方法：

| 方法 | 说明 |
| --- | --- |
| `Total()` | 返回所有页中匹配行的总数。 |
| `LastPage()` | 返回最后一页的页码。 |
| `Links()` | 返回要渲染的页面链接，与 JSON 中 `links` 数组的内容一致。 |
| `OnEachSide(count)` | 返回一个新的分页器，在 `Links` 中当前页两侧各有 `count` 个页面链接。 |

`CursorPaginator`（由 `CursorPaginate` 返回）添加游标辅助方法：

| 方法 | 说明 |
| --- | --- |
| `PreviousCursor()`、`NextCursor()` | 返回上一页或下一页的游标，在两端时返回零值游标。 |
| `OnFirstPage()` | 返回当前页是否为第一页。 |

<a name="customizing-pagination-urls"></a>
### 自定义分页 URL

默认情况下，分页 URL 从当前请求的 URL 开始，只添加 `page` 参数，例如 `https://example.com/users?page=2`。请求的其他查询参数会被丢弃，因此翻到第 2 页会丢掉当前的搜索或排序。调用 `WithQueryString` 可保留整个查询字符串：

```go
users, err := model.Query[models.User]().OrderBy("name").Paginate(r, r.Page(15))
if err != nil {
	return web.Fail(err)
}

return web.JSON(users.WithQueryString())
```

`WithQueryString` 会保留请求中的每个参数，包括处理器从未读取的参数。如果你只想保留处理器使用的参数，请把它们作为 `url.Values` 传给 `Appends`，该类型来自标准库的 `net/url`。`Appends` 会省略空值，因此当请求没有搜索条件时，页面 URL 中也不会有 `search=` 参数。例如，这个处理器按名称搜索用户，并在每个页面链接中保留搜索条件：

```go
var filters struct {
	Search string `json:"search"`
}
if err := r.QueryInto(&filters); err != nil {
	return web.Fail(err)
}

users, err := model.Query[models.User]().
	When(filters.Search != "", func(q *model.Builder[models.User]) *model.Builder[models.User] {
		return q.Where("name", "like", "%"+filters.Search+"%")
	}).
	OrderBy("name").
	Paginate(r, r.Page(15))
if err != nil {
	return web.Fail(err)
}

return web.JSON(users.Appends(url.Values{"search": {filters.Search}}))
```

要从另一个路径构建页面 URL，例如 `https://example.com/admin/users?page=2`，请调用 `WithPath`：

```go
return web.JSON(users.WithPath("/admin/users"))
```

`WithQueryString`、`Appends` 和 `WithPath` 都会返回一个新的分页器，并保持你调用它们的分页器不变，因此请返回或传递它们给出的分页器。

<a name="multiple-paginators-per-page"></a>
### 每页多个分页器

当在同一页上渲染多个分页列表时，例如用户列表与文章列表并排的仪表盘，请用 `r.PageNamed` 给每个列表分配自己的查询参数。它从你指定的参数读取页码（或 `CursorPaginate` 的游标），并把页码写入页面 URL 中的该参数。请对两个分页器都调用 `WithQueryString`，这样对其中一个列表分页时会保留另一个列表的位置：

```go
users, err := model.Query[models.User]().OrderBy("name").Paginate(r, r.PageNamed("users", 15))
if err != nil {
	return web.Fail(err)
}

posts, err := model.Query[models.Post]().Latest("id").Paginate(r, r.PageNamed("posts", 15))
if err != nil {
	return web.Fail(err)
}

return inertia.Render("Dashboard", inertia.Props{
	"users": users.WithQueryString(),
	"posts": posts.WithQueryString(),
})
```

<a name="fetching-a-specific-page"></a>
### 获取指定页

默认情况下，`r.Page` 从请求的查询字符串读取页码或游标。当页码来自其他地方时，例如 JSON 请求体，请设置 `r.Page` 返回的 `pagination.Page` 的 `Number` 字段。对于游标，请用 `pagination.ParseCursor` 解析文本，并改为设置 `Cursor` 字段：

```go
type UserSearch struct {
	Page int `json:"page"`
}

func Search(r *web.Request) *web.Response {
	search, err := r.Bind[UserSearch]()
	if err != nil {
		return web.Fail(err)
	}

	page := r.Page(15)
	page.Number = search.Page

	users, err := model.Query[models.User]().OrderBy("id").Paginate(r, page)
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(users)
}
```

[控制台命令](/go/docs/console)或测试没有请求可读取，因此请自行构建 `pagination.Page` 并传入命令的上下文。没有 `URL` 时，页面 URL 从 `/` 开始：

```go
posts, err := model.Query[models.Post]().
	OrderBy("id").
	Paginate(ctx, pagination.Page{Number: 2, Size: 15})
```

<a name="manually-creating-a-paginator"></a>
### 手动创建分页器

有时条目来自查询构建器之外的来源，例如原生 SQL 或外部 API。请自行获取一页条目，然后把该页的条目、总数和页码传给 `pagination.New`。`page.Offset()` 返回该页之前的行数，供查询的 `offset` 使用：

```go
package subscribers

import (
	"go.laravel.com/db"
	"go.laravel.com/pagination"
	"go.laravel.com/web"
)

func Index(r *web.Request) *web.Response {
	page := r.Page(15)

	subscribers, err := db.Select[Subscriber](r,
		"select id, email from subscribers order by id limit ? offset ?", page.Size, page.Offset())
	if err != nil {
		return web.Fail(err)
	}

	total, err := db.SelectOne[int](r, "select count(*) from subscribers")
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(pagination.New(subscribers, total, page))
}
```

<a name="displaying-pagination-results"></a>
## 显示分页结果

<a name="converting-results-to-json"></a>
### 将结果转换为 JSON

分页器实现了 `json.Marshaler`，把条目编码在 `data` 下，并附带分页元数据和 URL。直接用 `web.JSON` 返回分页器；`r.Page(15)` 的第 2 页编码如下：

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
    "to": 16,
    "total": 45
}
```

当页数很多时，`links` 会包含前两页、当前页两侧各三页以及最后两页，并为省略的间隔插入 `{ "url": null, "label": "...", "active": false }` 条目。调用分页器的 `OnEachSide` 可调整当前页两侧显示的页数：

```go
return web.JSON(users.OnEachSide(1))
```

例如，在共 20 页的第 10 页，使用 `OnEachSide(1)` 时，`links` 数组包含 `1`、`2`、`...`、`9`、`10`、`11`、`...`、`19` 和 `20` 的条目：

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

`SimplePaginator` 的 JSON 输出省略 `last_page`、`last_page_url`、`links` 和 `total`，并添加 `current_page_url`。`CursorPaginator` 编码 `data`、`path`、`per_page`、`next_cursor`、`next_page_url`、`prev_cursor` 和 `prev_page_url`。

<a name="rendering-links-in-views"></a>
### 在视图中渲染链接

在[视图](/go/docs/views)中，Laravel 包含一个 `pagination::links` 视图，为你渲染分页器的链接。把分页器作为视图数据传入，然后在链接应出现的位置包含 `pagination::links`。它会渲染使用 Tailwind CSS 样式的带页码链接，两端为 **Previous** 和 **Next**，当所有条目都能放在一页时则不渲染任何内容：

```go
return web.View("posts.index", posts)
```

```html
<!-- resources/views/posts/index.html -->

{{range .Items}}
    <article>{{.Title}}</article>
{{end}}

{{template "pagination::links" .}}
```

来自 [`SimplePaginate`](#paginating-query-results) 或 [`CursorPaginate`](#cursor-pagination) 的分页器不统计页数，因此无法渲染带页码的链接。请改为包含 `pagination::simple`，它只渲染 **Previous** 和 **Next**，并适用于所有类型的分页器：

```html
{{template "pagination::simple" .}}
```

Tailwind CSS 只生成它在你自己文件中找到的类，因此新应用的 `resources/css/app.css` 列出了这些链接使用的类。如果你的应用样式表没有这一行，请添加它，否则链接会以无样式渲染：

```css
@source inline("flex items-center justify-between gap-1 rounded-md border border-gray-200 border-gray-300 border-gray-900 bg-gray-900 hover:bg-gray-50 px-3 py-1.5 text-sm text-white text-gray-400 text-gray-700");
```

如果你更愿意自己编写标记，请遍历分页器的 `.Links`。每个链接都有 `URL`、`Label`、`Page` 页码，以及标记当前页的 `Active` 标志。标签是纯文本，例如 `« Previous`、`2` 和 `Next »`，间隔的标签是 `...`：

```html
<nav>
    {{range .Links}}
        {{if .URL}}
            <a href="{{.URL}}" {{if .Active}}aria-current="page"{{end}}>{{.Label}}</a>
        {{else}}
            <span>{{.Label}}</span>
        {{end}}
    {{end}}
</nav>
```

要重新设计 `pagination::links` 和 `pagination::simple` 在整个应用中渲染的链接样式，请用 `vendor:publish` 把 Laravel 的分页视图复制到你的应用中，然后编辑 `resources/views/vendor/pagination/link.html`：

```shell
laravel vendor:publish pagination
```

<a name="rendering-links-with-inertia"></a>
### 使用 Inertia 渲染链接

把分页器作为 prop 传入，例如 `inertia.Props{"users": users}`，并用 Inertia 的 `Link` 组件渲染它的 `links`。「Previous」和「Next」标签包含 HTML 实体，因此请把标签作为 HTML 渲染：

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

如果你在多个页面上渲染分页链接，请把它提取为可复用的组件（例如 `<Pagination links={users.links} />`），让分页标记和样式集中在一处。

<a name="infinite-scroll"></a>
### 无限滚动

信息流通常以一条随用户滚动而增长的长列表呈现，比带页码的分页更易阅读。Inertia 的 `<InfiniteScroll>` 组件会在用户接近列表末尾时加载下一页。给 `inertia.Scroll` 传入一个获取该页的函数：

```go
package posts

import (
	"context"

	"go.laravel.com/inertia"
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
)

func Index(r *web.Request) *web.Response {
	return inertia.Render("Posts/Index", inertia.Props{
		"posts": inertia.Scroll(func(ctx context.Context) (any, error) {
			return model.Query[models.Post]().Latest("id").CursorPaginate(ctx, r.Page(15))
		}),
		"authors": inertia.Lazy(model.Query[models.User]().OrderBy("name").Get),
	})
}
```

为了加载下一页，组件只请求 `posts` prop。由于 Inertia 仅在响应包含某个 prop 时才运行它的函数，滚动请求会运行文章查询而跳过作者查询。

`inertia.Scroll(posts)` 也接受你已经获取的分页器。由于处理器会先运行所有查询，Inertia 才知道请求索要哪些 prop，因此当页面包含其他 prop 时，请优先传入函数。

在页面上，用 `<InfiniteScroll>` 包裹条目，把 `data` 设为 prop 的名称，并可选地传入 `loading` prop，在获取下一页时渲染指示器：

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

如果你更喜欢用「加载更多」按钮代替自动滚动，请添加 `manual` prop，并传入一个 `next` 渲染 prop，它接收 `loading`、`fetch` 和 `hasMore`：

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

有关反向滚动、滚动缓冲区和表格布局等其他选项，请查看 [Inertia 的无限滚动文档](https://inertiajs.com/docs/v3/data-props/infinite-scroll)。
