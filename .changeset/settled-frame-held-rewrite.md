---
"@solidjs/signals": patch
---

Keep the displayed value when a callback re-enters an onSettled owner and reads a held signal that has been rewritten before the next flush.
