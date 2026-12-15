---
"@solidjs/web": patch
---

Calling a render disposer again after it finishes no longer clears a later mount or removes its delegated event listeners.
