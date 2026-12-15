---
"@solidjs/signals": patch
---

Release deeply nested hydration snapshot scopes without overflowing the call stack. Descendants inside a separate snapshot scope still wait for that scope's own release.
