---
"@solidjs/signals": patch
---

Read the async iterator method once when a memo consumes a stream directly or through a promise. Streams that expose their method through a getter now start with the original receiver.
