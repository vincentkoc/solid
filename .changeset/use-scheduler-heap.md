---
"@solidjs/signals": patch
---

Reduce scheduler code size by using the shared dirty queue directly when inserting, updating and removing computations.
