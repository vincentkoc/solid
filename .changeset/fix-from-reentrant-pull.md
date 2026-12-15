---
"@solidjs/signals": patch
---

Finish an iteration when its producer closes it or disposes its owner during a call to `next()`, including when the producer returns a still-pending promise.
