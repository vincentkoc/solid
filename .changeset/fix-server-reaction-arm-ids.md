---
"solid-js": patch
---

Keep hydration IDs stable when a reaction is armed during server rendering. Tracking runs under a child of the reaction’s creating scope, and rearming releases the previous child.
