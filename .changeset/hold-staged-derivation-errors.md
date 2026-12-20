---
"@solidjs/signals": patch
---

Keep a staged derivation error until its action releases. A custom equality function could discard the error by treating it as equal to the last displayed value.
