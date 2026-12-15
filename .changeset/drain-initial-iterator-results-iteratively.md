---
"@solidjs/signals": patch
---

Drain long synchronous bursts from a memo's async iterator without exhausting the call stack during the initial read. Stop pulling when a yield or a call to the producer disposes the owner.
