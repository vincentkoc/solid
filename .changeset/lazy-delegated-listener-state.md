---
"@solidjs/web": patch
---

Allocate delegated listener bookkeeping when an event is first delegated, reducing the runtime included by applications that register no delegated events.
