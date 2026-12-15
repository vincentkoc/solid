---
"@solidjs/signals": patch
---

Reject deletion of an array store’s non-configurable length without changing its entries or breaking key enumeration. Projection drafts report the failed deletion to the caller.
