---
"@solidjs/universal": patch
---

Pass selected own spread properties named `__proto__`, `constructor`, or `toString` to custom renderers. The host receives their previous values when they change or disappear.
