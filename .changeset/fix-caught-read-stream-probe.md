---
"@solidjs/signals": patch
---

Keep the development caught-read diagnostic from probing a memo's returned stream a second time. A stream with a one-shot iterator getter can deliver its value and report the caught read.
