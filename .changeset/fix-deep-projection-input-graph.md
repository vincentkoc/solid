---
"@solidjs/signals": patch
---

Avoid call stack overflow when a projection reads back through a deeply nested chain of memo inputs. Shared upstream dependencies are visited once per search.
