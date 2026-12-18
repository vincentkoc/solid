---
"@solidjs/signals": patch
---

When a replacement getter shortens a plain array store, remove rows that reconciliation has already written beyond the new length.
