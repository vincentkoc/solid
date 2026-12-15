---
"@solidjs/signals": patch
---

Unlink direct lazy memo dependencies iteratively when their last reader is disposed. Preserve the order of last-observer hooks and cleanup callbacks.
