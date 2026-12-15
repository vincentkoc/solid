---
"@solidjs/signals": patch
---

Avoid reading an accessor when an ordinary store setter deletes its key or removes its array index by truncating the array.
