---
"solid-js": patch
---

Keep a disposed server owner out of the reuse pool while a callback can still resume in its scope. Cleanup registered by that callback can no longer attach to a different render.
