---
"@solidjs/signals": patch
---

Reduce bundled error-boundary code by reusing the installed boundary and verdict hooks and omitting unreachable lane and store handling.
