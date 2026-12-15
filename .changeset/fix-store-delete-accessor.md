---
"@solidjs/signals": patch
---

Deleting or truncating an already-tracked accessor in a plain store no longer calls its getter while staging the removal.
