---
"@solidjs/signals": patch
---

Avoid reading a backing getter solely to clean up its last store reader. Preserve writes staged during descriptor checks.
