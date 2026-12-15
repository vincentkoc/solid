---
"@solidjs/signals": patch
---

Dispose deep chains where a lazy memo and a computation it owns both read the preceding memo. Last-observer hooks and cleanups run synchronously in dependency order.
