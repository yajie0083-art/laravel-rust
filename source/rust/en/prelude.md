# The Prelude

- [Introduction](#introduction)
- [What the prelude includes](#what-the-prelude-includes)
- [Importing everything else](#importing-everything-else)
- [The testing prelude](#the-testing-prelude)

<a name="introduction"></a>
## Introduction

Most files in your application use the same handful of Laravel types: requests, responses, redirects, the router, and views. Instead of importing each one, you may import Laravel's prelude at the top of the file:

```rust
use laravel::prelude::*;

#[laravel::input]
pub struct Rename {
    name: Option<String>,
}

pub async fn store(request: Request) -> laravel::Result<Redirect> {
    let name = request.parse::<Rename>()?.name.or_abort(422)?;

    // ...

    Ok(Redirect::back())
}
```

Most examples in these docs assume this import.

<a name="what-the-prelude-includes"></a>
## What the prelude includes

The prelude includes the types most handlers and route files use:

- `Request`, `Response`, `Redirect`, `Json`, `Query`, and `StatusCode`
- `Router` and `Params` for your routes
- `Session`, `Inject`, and `Application`
- `Valid` for [validated input](/rust/docs/validation#validation-quickstart), and `Authenticated` for [the logged-in user](/rust/docs/authentication#retrieving-the-logged-in-user)
- The `route!` and `redirect!` macros for [route URLs](/rust/docs/urls#urls-for-routes) and [redirects](/rust/docs/responses#redirecting-to-routes)
- The `view` function and `data!` macro for [views](/rust/docs/views)
- The `Enum` and `Newtype` derives, for your own enums and single-field structs in [model columns](/rust/docs/models#enum-columns) and [form fields](/rust/docs/validation#enum-and-id-fields)

It also adds methods to types you already use:

- `context` and `with_context` on results, for [adding error context](/rust/docs/errors#adding-context)
- `or_abort` on options
- `can` and `authorize` for [authorization](/rust/docs/authorization#checking-abilities)
- `features` for [feature flags](/rust/docs/feature-flags#checking-features)
- `Rule::unique` and `Rule::exists` for [database validation rules](/rust/docs/validation#database-records)
- [String helpers](/rust/docs/strings) such as `snake`, and [date helpers](/rust/docs/time) such as `is_past`
- Spans such as `5.minutes()`
- `with_cookie` and `without_cookie` on responses
- `load` on a list of models and `with` on a relation, for [eager loading](/rust/docs/model-relationships#eager-loading)

These methods come from traits, so they only work in files that import the prelude. If the compiler says a method such as `or_abort` doesn't exist, check the file's imports.

<a name="importing-everything-else"></a>
## Importing everything else

Import everything else from its own module, such as `laravel::foundation::ServiceProvider` or `laravel::view::View`. The first example in each section of these docs shows its imports, and the examples after it assume them.

The prelude leaves out Laravel's `Result` and `Error` types so they don't replace Rust's own. Write them as `laravel::Result` and `laravel::Error`, as the handler above does.

<a name="the-testing-prelude"></a>
## The testing prelude

In your tests, import the testing prelude instead. It includes everything in the prelude, plus what your tests need to exercise your application:

- `get`, `post`, and the other request methods, to send requests to your application
- `command`, to run your console commands
- `assert_database_has` and the other database assertions
- The `json!` macro, for JSON request bodies and assertions

With that one import, a test can send a request and check what your application stored:

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn messages_can_be_posted(app: Application) {
    app.post("/messages")
        .json(json!({ "body": "Hello!" }))
        .await
        .assert_redirect();

    app.assert_database_has("messages", json!({ "body": "Hello!" })).await;
}
```

When you're ready to write tests of your own, the [testing guide](/rust/docs/testing) walks you through everything the test client can do, from acting as a logged-in user and checking your database to faking HTTP requests and traveling through time.
