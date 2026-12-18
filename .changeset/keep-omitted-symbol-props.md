---
"@solidjs/signals": patch
---

Keep own symbol-keyed properties in `omit` when Proxy is unavailable and `Reflect.ownKeys` is present. The hiding predicate receives each key in the source’s own order.
