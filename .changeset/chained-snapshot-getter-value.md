---
"@solidjs/signals": patch
---

Read delegated getters from their source store when taking a snapshot of a derived store. Snapshots now reflect source updates even when a memo previously read the getter.
