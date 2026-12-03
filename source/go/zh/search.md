# 搜索

- [简介](#introduction)
- [配置](#configuration)
    - [搜索引擎](#search-engines)
    - [创建索引](#creating-indexes)
- [让模型可搜索](#making-models-searchable)
    - [搜索标记](#search-tags)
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

`search` 包可以为你的[模型](/go/docs/models)添加全文搜索和语义搜索。例如，博客可以让读者按标题和正文搜索文章，同时只显示已发布的条目。你在模型上标记搜索应读取的字段，`search.Query` 会返回匹配的模型，并且可以像任何模型查询一样筛选、排序和分页：

```go
// models/post.go
package models

import "time"

type Post struct {
	ID        int64     `json:"id"`
	UserID    int64     `json:"user_id" search:"filterable"`
	Title     string    `json:"title" search:"text,weight=3"`
	Body      string    `json:"body" search:"fulltext"`
	Published bool      `json:"published" search:"filterable"`
	CreatedAt time.Time `json:"created_at" search:"filterable,sortable"`
	UpdatedAt time.Time `json:"updated_at"`
}
```

处理器随后把读者的搜索词传给 `search.Query`，取回匹配的文章：

```go
posts, err := search.Query[models.Post](terms).
	WhereEq("published", true).
	Limit(15).
	Get(r)
```

默认情况下，Laravel 使用 `database` 引擎，它直接针对模型的表运行每次搜索，使用 `like` 条件以及数据库在 PostgreSQL、MySQL 和 MariaDB 上的全文索引。由于它不需要额外服务，也不需要单独复制你的数据，因此非常适合作为起点。

当应用的需求超出数据库搜索的能力时，例如读者期望拼写容错，或者某张表有数百万行，你可以只修改环境变量就切换到 [Meilisearch](#meilisearch)、[Typesense](#typesense) 或 [Turbopuffer](#turbopuffer)。这些服务会为可搜索的行维护专用索引，当模型发生变化时，Laravel 会保持该索引[同步](#keeping-the-index-in-sync)。无论使用哪种引擎，模型定义和搜索查询都保持不变。

<a name="configuration"></a>
## 配置

在 `bootstrap/app.go` 的 `Searchable` 中列出每个可搜索模型的零值：

```go
// bootstrap/app.go
Searchable: []any{models.Post{}},
```

Laravel 会在应用启动时验证每个列出的模型的搜索标记，如果某个模型没有搜索标记或使用了未知标记，就会返回错误。

Laravel 从环境变量读取搜索设置。默认值适用于大多数应用：

| 变量 | 默认值 | 作用 |
| --- | --- | --- |
| `SEARCH_ENGINE` | `database` | 选择搜索引擎：`database`、`meilisearch`、`typesense`、`turbopuffer` 或 `discard`。 |
| `SEARCH_QUEUE` | `false` | 通过[队列任务](#queueing-syncs)运行索引同步，而不是在请求期间执行。 |
| `SEARCH_PREFIX` | 无前缀 | 为每个索引名称和同步锁键添加文本前缀（例如 `staging_`），避免共用搜索服务或缓存的应用相互冲突。 |

<a name="search-engines"></a>
### 搜索引擎

`database` 引擎直接搜索 PostgreSQL、MySQL、MariaDB 和 SQLite，不需要额外的环境变量。如果你想禁用索引和搜索，例如在与生产环境共用数据库的预发布服务器上，请设置 `SEARCH_ENGINE=discard`。`discard` 引擎不存储任何内容、找不到任何结果，也不生成任何嵌入，因此它从不调用你的[嵌入器](#embedding-your-models)。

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
TYPESENSE_HOST=127.0.0.1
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
TURBOPUFFER_API_KEY=tpuf_your_key
TURBOPUFFER_REGION=gcp-us-central1
```

<a name="creating-indexes"></a>
### 创建索引

专用搜索引擎会维护由你的[搜索标记](#search-tags)推导出的索引设置，例如哪些字段可搜索、可筛选、可排序。运行 `search:index` 可以创建缺失的索引并推送这些设置：

```shell
laravel search:index
```

是否需要事先运行 `search:index` 取决于所用引擎：

- **Meilisearch** 在筛选、排序或使用嵌入器之前必须先运行 `search:index`，因为在这些设置被推送之前，Meilisearch 会拒绝筛选和排序。Laravel 会等待设置更新完成，因此部署后立即执行的搜索就能用上这些设置。
- **Typesense** 会在第一次写入时自动创建缺失的集合，因此只有在向已有集合添加新的标记字段时才需要 `search:index`。
- **Turbopuffer** 会在每次写入时自动创建命名空间并应用你的 schema，因此你可以立即开始写入文档，无需先运行 `search:index`（运行它会提前推送 schema 变更，而不必等到下一次写入）。
- **`database` 和 `discard`** 不维护单独的索引，因此 `search:index` 和 `search:delete-index` 会提示没有可执行的操作。

Typesense 和 Turbopuffer 都无法更改已有字段的类型，因此在修改某个标记字段的 Go 类型后，请运行 `search:delete-index`、`search:index` 和 `search:import` 重建索引。没有变化时再次运行 `search:index` 是安全的，因此你仍然可以在部署脚本中把它放在 `search:import` 之前。

要创建或更新特定模型的索引，请传入它们的名称：

```shell
laravel search:index Post
```

搜索尚不存在的索引会返回空结果，而不是报错，因此在你第一次导入之前页面仍能正常工作。如果新服务器上的搜索完全找不到结果，请检查 `SEARCH_PREFIX` 是否与创建索引时使用的前缀一致。

要删除索引及其所有文档和设置（例如用 `SearchIndex` 重命名索引之后），请用模型名称或索引名称运行 `search:delete-index`。除非名称已经以 `SEARCH_PREFIX` 开头，否则该前缀会自动加上：

```shell
laravel search:delete-index Post
laravel search:delete-index old_posts
```

当索引不存在时，该命令会提示没有可删除的内容，但仍会成功返回，因此清理旧索引的部署脚本可以安全地重复运行。

<a name="making-models-searchable"></a>
## 让模型可搜索

要让模型可搜索，请为搜索要读取的字段添加 `search` 结构体标签，并在 `bootstrap/app.go` 的 `Searchable` 中列出该模型的零值：

```go
// models/post.go
package models

type Post struct {
	ID        int64  `json:"id"`
	Title     string `json:"title" search:"text"`
	Published bool   `json:"published" search:"filterable"`
}
```

<a name="search-tags"></a>
### 搜索标记

搜索只读取你标记的字段，因此 `stripe_customer_id` 这类未标记的列不会进入索引。把字段标记为 `text` 即可将其标记为可搜索文本。如果你希望某个文本字段的匹配排名高于另一个（在支持字段权重的引擎上），请添加 `weight=N`：

```go
// models/post.go
package models

type Post struct {
	ID    int64  `json:"id"`
	Title string `json:"title" search:"text,weight=3"`
	Body  string `json:"body" search:"text"`
}
```

筛选和排序也需要标记，因为搜索只能对索引跟踪的字段进行筛选或排序。把字段标记为 `filterable` 即可在搜索查询中筛选它，标记为 `sortable` 即可排序它。可以用逗号组合多个标记，例如 `search:"filterable,sortable"` 或 `search:"text,filterable"`。

每个搜索标记都控制索引如何对待该字段：

| 标记 | 作用 |
| --- | --- |
| `text` | 把字段标记为可搜索文本。 |
| `weight=N` | 在支持权重的引擎上，让该文本字段的匹配排名高于权重更低的字段。 |
| `filterable` | 让字段可用于搜索筛选。 |
| `sortable` | 让字段可用于搜索结果的排序。 |

文本标记适用于字符串字段，每个可搜索模型至少需要一个文本标记。`filterable` 和 `sortable` 适用于字符串、数字、布尔值、`time.Time` 字段，以及能序列化为文本的类型，例如 `uuid.UUID`。模型的主键始终会被索引，无需标记即可筛选或排序。主键不能标记为文本搜索；如果某个查询可能是 ID，请在处理器中改为按主键查找该行。

<a name="engine-specific-behavior"></a>
### 各引擎的行为差异

虽然模型定义和搜索查询在不同引擎之间保持不变，但每个引擎在文本匹配、字段索引和结果排序方面都有自己的优势和细节。在选择或切换引擎时，请留意以下内容。

<a name="database-engine"></a>
#### Database

在 `database` 引擎上，`text` 会执行不区分大小写的子串 `like` 匹配（`%terms%`），并忽略 `weight=N`。为了在数据库查询中获得更好的性能或更严格的匹配，你可以使用另外两种文本标记：

- `prefix` 执行前缀 `like` 匹配（`terms%`），可以使用标准索引，适合电子邮件地址或 slug 之类的字段。
- `fulltext` 执行基于词的全文搜索并按相关性排序，适合个人简介或文章正文这类长文本。

```go
// models/user.go
package models

type User struct {
	ID    int64  `json:"id"`
	Name  string `json:"name" search:"text"`
	Email string `json:"email" search:"prefix"`
	Bio   string `json:"bio" search:"fulltext"`
}
```

专用引擎会把 `prefix` 和 `fulltext` 与 `text` 同等对待，因为它们本身就会自动处理分词、前缀匹配和全文索引。

在 PostgreSQL、MySQL 和 MariaDB 上，`fulltext` 字段需要全文索引。请在迁移中用 [`table.FullText`](/go/docs/schema#creating-indexes) 创建它：

```go
table.Text("body")
table.FullText("body")
```

<a name="meilisearch-and-typesense"></a>
#### Meilisearch 与 Typesense

Meilisearch 和 Typesense 会按整词和词前缀匹配，并支持拼写容错，而不是匹配任意子串，因此 `onara` 不会匹配 "Editorial Carbonara"，而 `otw` 会匹配 "Taylor Otwell"。

在 Typesense 上，主键以文本形式存储，因此搜索无法按主键排序，也无法用 `WhereLt`、`WhereLe`、`WhereGt` 或 `WhereGe` 筛选它（只能用 `WhereEq`、`WhereNe`、`WhereIn` 和 `WhereNotIn`）。

<a name="turbopuffer-engine"></a>
#### Turbopuffer

Turbopuffer 按整词匹配，并把搜索词的最后一个词当作前缀。Turbopuffer 不支持对带有搜索词的查询排序，因此除非搜索词为空，否则 `OrderBy`、`Latest` 和 `Oldest` 在那里会返回错误。

<a name="naming-the-index"></a>
### 命名索引

默认情况下，每个可搜索模型的索引以其表名命名，并在前面加上 `SEARCH_PREFIX`。在 `database` 引擎上，索引就是表本身。如果你希望使用不同的索引名称（例如两个模型共用一张表），请在模型上定义 `SearchIndex` 方法：

```go
func (Post) SearchIndex() string {
	return "articles"
}
```

<a name="choosing-which-rows-are-searchable"></a>
### 选择哪些行可被搜索

默认情况下，模型表中的每一行都可被搜索。当只有部分行应出现在搜索结果中时（例如只包含已发布的文章、绝不包含草稿），请在模型上定义 `SearchIndexed` 方法。它接收模型的查询并缩小范围。每次搜索、同步和导入都从它返回的查询开始，因此即使不写 `WhereEq("published", true)` 也绝不会出现草稿：

```go
func (Post) SearchIndexed(q *model.Builder[Post]) *model.Builder[Post] {
	return q.WhereEq("published", true)
}
```

由于 `SearchIndexed` 使用普通的模型查询，它支持任何条件，也支持用 `With` 进行预加载。

<a name="searching"></a>
## 搜索

把模型类型和要查找的搜索词传给 `search.Query`，然后用 `Get`、`First`、`Keys`、`Paginate` 或 `SimplePaginate` 之类的终结方法执行它。默认情况下，结果按相关性排序。例如，下面的处理器使用 [`r.Query`](/go/docs/requests#query-string-input) 读取 `q` 查询参数，并以 JSON 返回匹配的文章：

```go
// handlers/posts/index.go
package posts

import (
	"go.laravel.com/search"
	"go.laravel.com/web"

	"app/models"
)

type PostSearch struct {
	Q string `json:"q"`
}

func Index(r *web.Request) *web.Response {
	params, err := r.Query[PostSearch]()
	if err != nil {
		return web.Fail(err)
	}

	posts, err := search.Query[models.Post](params.Q).Get(r)
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(posts)
}
```

除了 `Get`，你还可以只取最佳匹配、限制结果数量，或者在不加载模型的情况下只取匹配的主键：

```go
post, err := search.Query[models.Post]("carbonara").First(r)

posts, err := search.Query[models.Post]("carbonara").Limit(5).Get(r)

ids, err := search.Query[models.Post]("carbonara").Keys(r)
```

没有匹配项时，`First` 会返回 `*db.NotFoundError`（响应为 `404`）。要对结果分页，请调用 `Paginate` 或 `SimplePaginate`，[分页](#pagination)一节有详细说明。

<a name="filtering-and-ordering"></a>
### 筛选与排序

搜索接受与模型查询相同的筛选条件。使用 `WhereEq`、`WhereNe`、`WhereLt`、`WhereLe`、`WhereGt` 和 `WhereGe` 将列与值比较，使用 `WhereIn` 或 `WhereNotIn` 与一组值比较：

```go
posts, err := search.Query[models.Post](terms).
	WhereEq("published", true).
	WhereNe("user_id", user.ID).
	WhereGe("created_at", time.Now().AddDate(0, 0, -30)).
	Limit(20).
	Get(r)
```

默认情况下，结果按相关性排序。如果你的搜索页允许用户覆盖相关性排序（例如把匹配的文章按最新优先排序，或按价格排序商品），请调用 `OrderBy`、`OrderByDesc`、`Latest` 或 `Oldest`：

```go
posts, err := search.Query[models.Post](terms).
	WhereEq("published", true).
	Latest("created_at").
	Get(r)
```

外键是最常见的筛选条件之一，例如在多租户应用中把文档限定到当前团队。请把外键标记为 `search:"filterable"`，并在每次搜索时按它筛选：

```go
type Document struct {
	ID     int64  `json:"id"`
	TeamID int64  `json:"team_id" search:"filterable"`
	Title  string `json:"title" search:"text"`
}

documents, err := search.Query[models.Document](terms).
	WhereEq("team_id", team.ID).
	Paginate(r, r.Page(15))
```

有些筛选只在读者要求时才应用，例如从搜索框旁边的菜单中选择的分类。请把条件和添加筛选的函数传给 `When`，它只在条件为真时调用该函数，这样搜索就能保持一条链，而不必重新给变量赋值：

```go
type PostSearch struct {
	Q        string `json:"q"`
	Category string `json:"category"`
}

params, err := r.Query[PostSearch]()
if err != nil {
	return web.Fail(err)
}

posts, err := search.Query[models.Post](params.Q).
	WhereEq("published", true).
	When(params.Category != "", func(
		q *search.Builder[models.Post],
	) *search.Builder[models.Post] {
		return q.WhereEq("category", params.Category)
	}).
	Paginate(r, r.Page(15))
```

每个筛选条件都要传入字段类型的值，例如 `team_id` 用整数、`published` 用 `bool`、`created_at` 用 `time.Time`。Laravel 会按你传入的形式把值发送给引擎，并把 `time.Time` 转换为索引中保存的 Unix 秒数，因此在按日期或数字筛选之前，请先解析从查询字符串读取的日期或数字。

每个 `Where` 方法都会添加一个条件，所有匹配项都必须满足它。要匹配同一个字段的多个值中的任意一个，例如属于两个分类中任一个的文章，请使用 `WhereIn`：

```go
posts, err := search.Query[models.Post](terms).
	WhereEq("published", true).
	WhereIn("category", []string{"go", "rust"}).
	Get(r)
```

搜索只能按主键或标记为 `filterable` 的字段筛选，也只能按主键或标记为 `sortable` 的字段排序。

<a name="loading-relationships"></a>
### 加载关联

由于搜索返回的是普通模型，你可以像在模型查询上一样，用 `With` 预加载它们的[关联](/go/docs/model-relationships)：

```go
posts, err := search.Query[models.Post](terms).
	With("user").
	Paginate(r, r.Page(15))
```

要在该模型的每次搜索中预加载某个关联，请在 [`SearchIndexed`](#choosing-which-rows-are-searchable) 内调用 `With`。

<a name="pagination"></a>
### 分页

要对搜索结果分页，请调用 `Paginate` 或 `SimplePaginate`。两者返回的类型与[分页指南](/go/docs/pagination)中描述的 `*pagination.Paginator` 和 `*pagination.SimplePaginator` 相同。它们的页面链接会保留请求的完整查询字符串，因此 `/posts?q=carbonara&sort=new` 的第 2 页会链接到 `/posts?q=carbonara&sort=new&page=2`：

```go
posts, err := search.Query[models.Post](terms).
	WhereEq("published", true).
	Paginate(r, r.Page(15))
```

`Paginate` 会统计每个匹配行，以便显示总页数。如果你只需要上一页和下一页链接，请调用 `SimplePaginate` 跳过统计。

<a name="engine-options"></a>
### 引擎选项

每个搜索服务都提供 Laravel 未封装的特性，例如 Meilisearch 用于按字段值统计匹配数量的 facets。通过 `Options` 传入服务自身的参数，Laravel 会把它们合并进发出的请求；当你需要以 `map[string]any` 形式获取服务的完整 JSON 响应时，请调用 `Raw`。`database` 引擎不发送请求，因此在那里使用 `Options` 或 `Raw` 的搜索会返回错误。在这个例子中，处理器按作者统计匹配的文章数量：

```go
results, err := search.Query[models.Post](terms).
	Options(map[string]any{"facets": []string{"user_id"}}).
	Raw(r)
if err != nil {
	return web.Fail(err)
}

return web.JSON(results["facetDistribution"])
```

任何与 Laravel 发送的参数同名的选项都会替换 Laravel 的值。例如，传入 Meilisearch 的 `filter` 或 Typesense 的 `filter_by` 会替换 Laravel 生成的筛选条件，传入 `per_page` 之类的分页选项则会覆盖 `Limit` 和 `Paginate`。

传入原生筛选选项也是在跨不同字段表达 `OR` 条件的方式。由于它会替换 Laravel 构建的所有筛选条件（包括 `team_id` 之类的租户筛选），请把所有必需条件都写进表达式。例如，在 Meilisearch 上，`team_id`、`shared` 和 `owner_id` 都标记为 `filterable` 时：

```go
filter := fmt.Sprintf(
	"team_id = %d AND (shared = true OR owner_id = %d)",
	team.ID,
	user.ID,
)

documents, err := search.Query[models.Document](terms).
	Options(map[string]any{"filter": filter}).
	Get(r)
```

<a name="semantic-search"></a>
## 语义搜索

文本搜索只能找到包含读者所写词语的文章，但读者常常会用不同的词来描述自己想要的内容。输入 "pasta recipes" 的人想要的是你那篇题为 "How I make carbonara" 的文章，尽管后者从未使用 "pasta" 这个词。

语义搜索按含义匹配文章。嵌入模型会把每篇文章的文本转换成嵌入，即一串数字，含义相近的文本在这串数字上彼此接近；每次搜索都会把读者的搜索词与已存储的嵌入进行比较。

<a name="embedding-your-models"></a>
### 为模型生成嵌入

要让模型可按含义搜索，请在模型上定义 `SearchEmbeddingDimensions`，返回你的嵌入模型输出的维度数，例如 OpenAI 的 `text-embedding-3-small` 为 1,536：

```go
// models/post.go
func (Post) SearchEmbeddingDimensions() int {
	return 1536
}
```

Laravel 如何存储这些向量取决于你的搜索引擎：

- **Meilisearch、Typesense 和 Turbopuffer** 会把每个模型的嵌入直接与其他字段一起存储在搜索索引中，因此数据库表不需要 `embedding` 列。添加 `SearchEmbeddingDimensions` 之后，请运行 `search:index`（在 Meilisearch 和 Typesense 上），让索引包含向量字段，然后运行 [`search:import`](#importing-and-flushing) 为已有的行生成嵌入。
- **`database`** 会把每个模型的嵌入存储在模型表中名为 `embedding` 的向量列里（在 PostgreSQL（使用 pgvector）和 MariaDB 11.7+ 上受支持）。

<a name="storing-embeddings-in-your-database"></a>
#### 在数据库中存储嵌入

如果你使用 `database` 引擎，请在迁移中添加一个可为空的 `embedding` 向量列，维度数与嵌入相同。你的模型结构体不需要为此添加字段。在 PostgreSQL 上，请先调用 `schema.EnsureVectorExtension`，在需要时安装 pgvector：

```go
// database/migrations/2026_11_21_090000_add_embedding_to_posts_table.go
func addEmbeddingToPostsTable(ctx context.Context) error {
	if err := schema.EnsureVectorExtension(ctx); err != nil {
		return err
	}

	return schema.Alter(ctx, "posts", func(table *schema.Blueprint) {
		table.Vector("embedding", 1536).Nullable()
	})
}
```

在 PostgreSQL 上，你可以链式调用 `.Index()`（或调用 `table.VectorIndex("embedding")`）添加 HNSW 向量索引，从而在大表上加快语义搜索。要了解更多，请参阅[表结构构建器指南中关于向量列的部分](/go/docs/schema#vector-columns)：

```go
table.Vector("embedding", 1536).Nullable().Index()
```

<a name="registering-an-embedder"></a>
#### 注册嵌入器

Laravel 本身不会调用嵌入服务，因此请实现 `search.Embedder`（按相同顺序为每段输入文本返回一个 `db.Vector`），并在 `bootstrap/app.go` 中把它注册为 `SearchEmbedder`：

```go
// services/embedder.go
package services

import (
	"context"

	"go.laravel.com/db"
)

type Embedder struct{}

func (Embedder) Embed(ctx context.Context, texts []string) ([]db.Vector, error) {
	// Generate embeddings with OpenAI or another provider...
	return nil, nil
}
```

```go
// bootstrap/app.go
return laravel.Options{
	SearchEmbedder: services.Embedder{},
	// ...
}
```

注册之后，Laravel 会在模型[同步](#keeping-the-index-in-sync)时为其生成嵌入（每次调用最多 100 行）。在 `database` 引擎上，Laravel 仍会在 `model.Create` 之后以及标记字段更新之后为模型生成嵌入，把向量保存到 `embedding` 列，而不会触发另一次同步。要为已存在的行生成嵌入，请运行 [`search:import`](#importing-and-flushing)。

<a name="customizing-the-embedded-text"></a>
#### 自定义被嵌入的文本

默认情况下，Laravel 会嵌入所有标记为 `text`、`prefix` 或 `fulltext` 的非空文本字段，并用空行连接它们。未标记的列永远不会被嵌入，也不会发送到索引。

要自定义被嵌入的文本（例如当正文超出模型的 token 上限时只嵌入标题），请定义 `SearchEmbeddingInput`。由于 Laravel 无法判断 `SearchEmbeddingInput` 读取了哪些字段，定义它会导致每次更新都同步，除非你也定义了 [`SearchNeedsReindex`](#keeping-the-index-in-sync)：

```go
func (p Post) SearchEmbeddingInput() string {
	return p.Title
}
```

当要嵌入的文本为空时，Laravel 会跳过对你的嵌入器的调用，并清除模型已存储的嵌入。

<a name="searching-by-meaning"></a>
### 按含义搜索

调用 `Semantic` 可以按文章已存储的嵌入与读者搜索词的嵌入之间的接近程度排序，最相似的排在前面。Laravel 在搜索运行时嵌入搜索词，而不会直接匹配文章文本，因此 "pasta recipes" 能找到那篇 carbonara 文章：

```go
posts, err := search.Query[models.Post]("pasta recipes").
	Semantic().
	Limit(10).
	Get(r)
```

接近程度用余弦相似度衡量，1 表示含义完全相同，无关文本的值会趋近 0。在 `database` 引擎上，语义搜索默认只保留相似度至少为 `0.4` 的文章。Meilisearch、Typesense 和 Turbopuffer 会按相似度对所有文章排序，不设自己的截断值。请传入 `MinSimilarity` 自行设置截断值。Turbopuffer 没有相似度截断值，因此在那里使用 `MinSimilarity` 会返回错误：

```go
posts, err := search.Query[models.Post](q).
	Semantic().
	MinSimilarity(0.5).
	Paginate(r, r.Page(15))
```

在 Meilisearch 上，`MinSimilarity` 是 Meilisearch 排名分数的阈值，而不是余弦相似度的阈值，含义无关的文章在那里大约得 0.5 分。

由于每个嵌入模型对余弦相似度分数的分布不同，你可能需要针对自己的数据调整 `MinSimilarity`：测试几个示例查询，并在不相关结果开始出现的位置提高阈值。

筛选、`With`、`Limit` 和所有终结方法的行为与文本搜索相同。由于顺序由相似度决定，在语义搜索上调用 `OrderBy`、`OrderByDesc`、`Latest` 或 `Oldest` 会返回错误，并说明冲突。搜索词为空的语义搜索或混合搜索也会返回错误，因此当搜索框为空时请回退到文本搜索。

<a name="hybrid-search"></a>
### 混合搜索

语义搜索可能漏掉包含精确关键词或产品编号的文章，而文本搜索会漏掉用不同措辞表达同一想法的文章。调用 `Hybrid` 可以结合两者，把文本排名和语义排名合并，让在两者中都得分较高的文章排在前面：

```go
posts, err := search.Query[models.Post](q).
	Hybrid().
	Paginate(r, r.Page(15))
```

文本排名和语义排名默认权重相同（`1` 和 `1`）。要强调其中一个，请调用 `Weights`，先传文本权重，再传语义权重。这些数字是相对的：传入 `1` 和 `2` 会让语义的作用是文本匹配的两倍，这在读者很少能猜中你确切术语的帮助中心里效果很好：

```go
posts, err := search.Query[models.Post](q).
	Hybrid().
	Weights(1, 2).
	Paginate(r, r.Page(15))
```

`MinSimilarity` 设置混合搜索中语义部分的相似度下限，因此既不匹配读者用词、也不匹配其含义的文章永远不会出现。

每个引擎合并两种排名的方式各不相同，因此同一次搜索在不同引擎上可能得到不同的文章顺序。

<a name="letting-the-engine-embed"></a>
### 交由引擎生成嵌入

如果你不想从应用里调用嵌入服务，Meilisearch、Typesense 和 Turbopuffer 可以自行生成文档和搜索词的嵌入。你的模型只需要标准的 `search` 标签，无需 `SearchEmbeddingDimensions` 方法，也无需注册 `SearchEmbedder`：

```go
// models/post.go
package models

type Post struct {
	ID    int64  `json:"id"`
	Title string `json:"title" search:"text,weight=3"`
	Body  string `json:"body" search:"text"`
}
```

使用下面任一示例为你选择的引擎配置好嵌入环境变量之后，`Semantic()` 和 `Hybrid()` 就会自动生效。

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

如果使用 Meilisearch 自行运行的 Hugging Face 模型，请把 `MEILISEARCH_EMBEDDING_SOURCE` 设为 `huggingFace`；如果使用 OpenAI，则设为 `openAi`，并在 `MEILISEARCH_EMBEDDING_MODEL` 中指定模型名称。使用 OpenAI 模型还需要 `MEILISEARCH_EMBEDDING_API_KEY`：

```ini
MEILISEARCH_EMBEDDING_SOURCE=huggingFace
MEILISEARCH_EMBEDDING_MODEL=BAAI/bge-small-en-v1.5
```

```ini
MEILISEARCH_EMBEDDING_SOURCE=openAi
MEILISEARCH_EMBEDDING_MODEL=text-embedding-3-small
MEILISEARCH_EMBEDDING_API_KEY=sk-your-key
```

由于 Meilisearch 把嵌入器配置存储在每个索引的设置中，请运行 `laravel search:index`（即使应用是全新的、还没有数据也要运行），在你的可搜索索引上注册嵌入器。Meilisearch 会嵌入每个模型标记文本字段的前 400 字节，这些字段用空行连接。

如果你之后更改了来源、模型或标记的文本字段（或者取消设置 `MEILISEARCH_EMBEDDING_SOURCE`），请再次运行 `laravel search:index` 以更新或移除嵌入器。

如果你更愿意自行配置嵌入器（例如带有自定义 `documentTemplate` 的嵌入器，如 [Meilisearch 的 AI 搜索指南](https://www.meilisearch.com/docs/capabilities/hybrid_search/getting_started)所述），请改为把 `MEILISEARCH_EMBEDDER` 设置为其名称，`search:index` 不会改动它的设置：

```ini
MEILISEARCH_EMBEDDER=posts
```

<a name="keeping-the-index-in-sync"></a>
## 保持索引同步

每当应用对可搜索模型调用 `model.Create`、`model.Update`、`model.Save` 或 `model.Delete` 时，Laravel 会在写入的[数据库事务](/go/docs/database#transactions)提交后同步该行。如果事务回滚，则不会同步任何内容。

Typesense 和 Turbopuffer 会在同步写入返回时立即反映该写入。Meilisearch 在后台异步应用写入，因此新增或更新的文章在 `model.Create` 或 `model.Update` 返回后可能需要片刻才会出现在搜索结果中。

每次同步都会通过 [`SearchIndexed`](#choosing-which-rows-are-searchable) 重新读取该行。如果 `SearchIndexed` 仍返回该行，Laravel 就把它的标记字段发送到索引。如果不返回（例如文章被取消发布或删除），Laravel 会把该行从索引中移除。

只有 search 标签的模型仅在标记字段发生变化时才同步，因此在每次页面浏览时调用 `model.Increment(r, &post, "views", 1)` 会跳过同步。定义了 `SearchIndexed` 或 `SearchEmbeddingInput` 的模型会在每次更新时同步，因为任何列的更新都可能改变该行是否应进入索引，或改变索引中的内容。要改为指定触发同步的列，请定义 `SearchNeedsReindex`：

```go
func (Post) SearchNeedsReindex(e model.Updated[Post]) bool {
	for _, column := range []string{"title", "body", "published"} {
		if _, ok := e.Changed(column); ok {
			return true
		}
	}

	return false
}
```

如果搜索引擎在同步期间失败（例如搜索服务无法访问），数据库写入仍然会成功，因为该行已经保存，而重试请求可能会把它保存两次。`model.Create` 和其他模型写入都会返回 `nil`，无论在 `db.Transaction` 内部还是外部，Laravel 会把同步错误报告给应用的错误报告器。要在短暂故障期间自动重试，请启用[队列同步](#queueing-syncs)。服务恢复后，请调用 `search.Sync` 或运行 [`search:import`](#importing-and-flushing) 发送遗漏的行。由于你是直接调用 `search.Sync`，它会把同步错误返回给调用方。

`database` 引擎直接查询你的表，没有单独的索引需要同步，唯一的例外是定义了 [`SearchEmbeddingDimensions`](#embedding-your-models) 的模型嵌入。

<a name="queueing-syncs"></a>
### 队列同步

默认情况下，Laravel 会在写入模型的请求期间同步索引。在生产环境中，请设置 `SEARCH_QUEUE=true`，让同步在你的[队列](/go/docs/queues)上运行，这样缓慢的搜索服务就不会拖慢 Web 请求：

```ini
SEARCH_QUEUE=true
```

队列同步携带模型的键，并在工作进程运行时重新读取该行，因此索引会收到最新保存的版本。当编辑在几秒内多次自动保存文章时，Laravel 会对单行同步进行[防抖](/go/docs/queues#debounced-jobs)，先等待 5 秒（最长等待 1 分钟）再运行。如果搜索服务暂时不可用，队列同步最多重试 10 次，退避间隔为 1 秒、5 秒和 30 秒，之后会带着指明模型和键的错误（例如 `search: syncing models.Post 42: ...`）进入失败任务表。

每个单行同步还会在默认[缓存](/go/docs/cache)存储中获取该行的锁，防止较旧、较慢的同步覆盖较新的同步。如果队列同步发现该行已被锁定，它会释放回队列并在一秒后重试，这算作 10 次尝试中的一次。由于防抖和行锁都存放在缓存中，请在生产环境使用 `database` 或 `redis` 这样的共享缓存存储。

要调整防抖窗口，请在 `bootstrap/app.go` 中 `laravel.Options` 的 [`Configure` 回调](/go/docs/configuration#changing-laravels-configuration)里设置 `cfg.Search.DebounceFor` 和 `cfg.Search.MaxWait`：

```go
// bootstrap/app.go
return laravel.Options{
	Configure: func(cfg *config.Config, env *config.Env) {
		cfg.Search.DebounceFor = 10 * time.Second
		cfg.Search.MaxWait = 2 * time.Minute
	},
	// ...
}
```

<a name="writes-that-skip-model-events"></a>
### 跳过模型事件的写入

`db.Table("posts").Update` 或 `Insert` 等批量查询操作不会分发[模型事件](/go/docs/models#events)，因此 Laravel 不会自动同步它们。执行批量写入后，请把模型、模型切片或模型查询传给 `search.Sync`：

```go
_, err := db.Table("posts").
	WhereEq("user_id", user.ID).
	Update(r, db.Values{"published": false})
if err != nil {
	return web.Fail(err)
}

err = search.Sync(r, model.Query[models.Post]().WhereEq("user_id", user.ID))
```

`search.Sync` 会从你传入的模型、切片或查询中提取主键，通过 [`SearchIndexed`](#choosing-which-rows-are-searchable) 以 500 行为一块重新查询数据库，更新插入仍然匹配的行，并移除已不存在或不再匹配 `SearchIndexed` 的键。当 `SEARCH_QUEUE=true` 时，它会每 500 行分发一个队列任务，且不做防抖。

查询只能找到仍然存在的行，因此批量删除之后，传给 `search.Sync` 的查询无法找到已删除的文章来移除它们。请先读取它们的键，再把只持有这些键的文章传给 `search.Sync`。每次同步在运行时都会重新读取它的行，并移除行已不存在的键：

```go
posts := model.Query[models.Post]().WhereEq("user_id", user.ID)

ids, err := posts.Pluck[int64](r, "id")
if err != nil {
	return web.Fail(err)
}

if _, err := posts.Delete(r); err != nil {
	return web.Fail(err)
}

deleted := make([]models.Post, len(ids))
for i, id := range ids {
	deleted[i] = models.Post{ID: id}
}

err = search.Sync(r, deleted)
```

<a name="pausing-syncing"></a>
### 暂停同步

当你需要写入许多行、又不想逐一同步时（例如在之后会导入整张表的填充器中），请传入一个用 `search.Muted` 包装的上下文：

```go
muted := search.Muted(ctx)

for _, post := range posts {
	if err := model.Create(muted, &post); err != nil {
		return err
	}
}
```

由于 `search.Muted` 返回的是一个派生上下文，不会修改 `ctx`，因此之后使用 `ctx` 的写入仍会正常同步。其他模型事件监听器仍会收到这些写入的事件，显式调用 `search.Sync` 也仍会同步被静默上下文中的行。要跳过包括同步在内的每个事件监听器，请使用 `event.Muted`。

<a name="importing-and-flushing"></a>
### 导入与清空

当你把已有模型设为可搜索或更改它的标记时，请用模型名称（例如 `Post` 或 `models.Post`）运行 `search:import`，以 500 行为一块更新插入 `SearchIndexed` 返回的每一行，并就地更新已有文档。当 `SEARCH_QUEUE=true` 时，Laravel 改为每 500 行排队一个任务。要先行清空索引（例如移除不再匹配 `SearchIndexed` 的过期文档），请传入 `--fresh`：

```shell
laravel search:import Post
laravel search:import Post --fresh
```

要在不重新导入的情况下移除模型索引中的每个文档，请运行 `search:flush`：

```shell
laravel search:flush Post
```

对于定义了 [`SearchEmbeddingDimensions`](#embedding-your-models) 的模型，`search:import` 还会为每一行重新生成嵌入（包括在 `database` 引擎上，它会填充 `embedding` 列）。在切换嵌入模型或更改模型嵌入的文本之后，请运行它。由于 Laravel 以 100 行为一批调用你的嵌入服务，导入大表可能需要一段时间。

<a name="custom-engines"></a>
## 自定义引擎

如果你想使用 Laravel 未内置的搜索服务（例如 Algolia），请实现 `search.Engine`。引擎负责存储文档，并用匹配的键回答搜索。Laravel 会把每个查询转换为 `search.Request`，根据你的标记验证筛选和排序，然后为引擎返回的键加载模型，因此引擎永远不会看到模型或数据库查询：

```go
type Engine interface {
	Upsert(
		ctx context.Context,
		index *search.Index,
		documents []search.Document,
	) error
	Delete(ctx context.Context, index *search.Index, keys []any) error
	Search(
		ctx context.Context,
		index *search.Index,
		request search.Request,
	) (search.Hits, error)
	Flush(ctx context.Context, index *search.Index) error
	SyncIndex(ctx context.Context, index *search.Index) error
	DeleteIndex(ctx context.Context, name string) (bool, error)
}
```

`search.Index` 描述了模型的标记字段，以便你的引擎从中推导设置。`SyncIndex` 在索引缺失时创建它并发送这些设置，`search:index` 会为每个可搜索模型调用它。请在 `bootstrap/app.go` 的 `Register` 选项中按名称注册你的引擎，然后用 `SEARCH_ENGINE=algolia` 选择它：

```go
// bootstrap/app.go
return laravel.Options{
	// ...

	Register: func(app *laravel.Registrar) error {
		app.SearchEngine("algolia", algolia.New())

		return nil
	},
}
```

[扩展包](/go/docs/packages#what-a-package-can-add)会在其 `Register` 方法中用 `app.SearchEngine` 以同样的方式注册搜索引擎。在 `bootstrap/app.go` 中注册的引擎会覆盖扩展包中同名的引擎。

<a name="testing"></a>
## 测试

我们建议在 `database` 引擎上运行测试。它会搜索你的测试数据库，因此测试可以创建文章并搜索它们，无需搜索服务。新应用会在 `tests/tests.go` 中把 `SEARCH_ENGINE` 设为 `database`：

```go
// tests/tests.go
laraveltest.Env(map[string]string{
	// ...
	"SEARCH_ENGINE": "database",
	// ...
}),
```

在这个例子中，测试创建两篇文章并搜索已发布的那篇：

```go
// tests/feature/search_test.go
package feature_test

import (
	"testing"

	"go.laravel.com/search"

	"app/database/factories"
	"app/models"
	"app/tests"
)

func TestSearchesFindOnlyPublishedPosts(t *testing.T) {
	client := tests.New(t)
	client.Create(factories.Post, func(p *models.Post) {
		p.Title, p.Published = "Carbonara at home", true
	})
	client.Create(factories.Post, func(p *models.Post) {
		p.Title, p.Published = "Draft about carbonara", false
	})

	posts, err := search.Query[models.Post]("carbonara").
		WhereEq("published", true).
		Get(client.Context())
	if err != nil || len(posts) != 1 || posts[0].Title != "Carbonara at home" {
		t.Errorf("found %v, %v, want only the published post", posts, err)
	}
}
```

如果你的大多数测试不关心搜索，可以改为在 `tests/tests.go` 中把 `SEARCH_ENGINE` 设为 `discard`。`discard` 引擎不保留任何内容、找不到任何结果，Laravel 也不会在它上面生成嵌入，因此创建定义了 [`SearchEmbeddingDimensions`](#embedding-your-models) 的模型不会调用你的嵌入器。需要搜索的测试则用 `laraveltest.Env(map[string]string{"SEARCH_ENGINE": "database"})` 重新设置 `database` 引擎。

<a name="testing-against-a-dedicated-engine"></a>
#### 针对专用引擎进行测试

引擎特有的行为（例如 Typesense 的拼写容错）只有在对接真实服务时才会体现出来（参见[各引擎的行为差异](#engine-specific-behavior)）。请把这类测试放在带有 `integration` 之类构建标签的文件中，用 `laraveltest.Env` 覆盖 `SEARCH_ENGINE`，并设置专用的 `SEARCH_PREFIX`（例如 `test_blog_`），这样清空或删除测试索引时永远不会碰到你的开发索引：

```go
//go:build integration

// tests/feature/search_integration_test.go
package feature_test

import (
	"testing"

	"go.laravel.com/laraveltest"
	"go.laravel.com/search"

	"app/database/factories"
	"app/models"
	"app/tests"
)

func TestTypesenseToleratesTypos(t *testing.T) {
	client := tests.New(t, laraveltest.Env(map[string]string{
		"SEARCH_ENGINE": "typesense",
		"SEARCH_PREFIX": "test_blog_",
	}))

	client.Command("search:flush Post").AssertSuccessful()
	client.Command("search:index Post").AssertSuccessful()

	// Defer deletion so it runs before the test context ends...
	defer client.Command("search:delete-index Post")

	client.Create(factories.Post, func(p *models.Post) {
		p.Title = "Carbonara at home"
	})

	posts, err := search.Query[models.Post]("carbonra").Get(client.Context())
	if err != nil || len(posts) != 1 {
		t.Errorf("found %v, %v, want the carbonara post", posts, err)
	}
}
```

请用 `-tags` 运行标记为 `integration` 的测试。普通的 `go test ./...` 会跳过带构建标签的文件，因此你日常的测试运行不需要搜索服务：

```shell
go test -tags integration ./...
```

语义搜索会调用你的 `SearchEmbedder` 来嵌入读者的搜索词，因此请把语义搜索也放进集成测试组。

> [!NOTE]
> 在 MySQL 和 MariaDB 上，全文搜索看不到未提交事务中写入的行，而刷新后的测试从不提交。要在 MySQL 或 MariaDB 上测试 `fulltext` 搜索，请在填充器中用 [`laraveltest.SeedOnce`](/go/docs/testing#seeding-the-database) 插入这些行，它的行会被提交。
