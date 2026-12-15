---
"solid-js": patch
---

Dispose deeply nested server owner trees without exhausting the call stack. If a cleanup disposes a sibling or retires a root during a boundary retry, finish the original teardown without touching a later render.
