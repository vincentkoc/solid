---
"@solidjs/web": patch
---

Keep array holes and indexed accessors off the JSON fast path when encoding server-function arguments or results. Checking an array for JSON eligibility no longer calls its indexed getters.
