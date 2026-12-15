---
"@solidjs/signals": patch
---

Inspecting an accessor on a plain store or listing the store’s keys no longer runs a getter from the backing object. A directly backed accessor with no getter or setter keeps its descriptor kind.
