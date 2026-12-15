---
"@solidjs/signals": patch
---

Notify tracked reads when reconciliation adds own `__proto__` or `prototype` data to a store, while continuing to withhold inherited values for those keys.
