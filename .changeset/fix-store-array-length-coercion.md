---
"@solidjs/signals": patch
---

Validate array length assignments before truncating store rows. Coercible lengths are stored as numbers, and failed conversions preserve the existing rows.
