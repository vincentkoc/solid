---
"@solidjs/universal": patch
---

Run host cleanup when a render root’s cleanup throws. The disposer still reports the first cleanup error and only runs once.
