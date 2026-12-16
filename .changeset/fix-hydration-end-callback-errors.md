---
"solid-js": patch
---

Run the remaining hydration-end callbacks and schedule registry cleanup when a callback throws. The first thrown value still reaches the caller.
