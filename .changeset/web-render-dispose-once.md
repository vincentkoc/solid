---
"@solidjs/web": patch
---

Release the render root even when owner cleanup throws. Calling an old disposer again no longer clears a later mount or removes its delegated event listeners.
