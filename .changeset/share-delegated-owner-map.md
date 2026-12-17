---
"@solidjs/web": patch
---

Store delegated listener bookkeeping on the container's owner map to save one allocation per registered container.
