---
"@solidjs/signals": patch
---

Create one row per slot at a fixed large integer offset, including when callback indexes round to the same number. Preserve row identity on count changes and dispose rows when moving to a disjoint window.
