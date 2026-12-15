---
"@solidjs/signals": patch
---

Avoid invoking store getters when disposing their last value or membership reader. Preserve a written data property even if the original getter would return the same value.
