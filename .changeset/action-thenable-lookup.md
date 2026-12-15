---
"@solidjs/signals": patch
---

Read a yielded thenable’s method once and preserve its receiver, including for callable thenables. If an iterator result’s thenable lookup fails, reject the action and release its held writes.
