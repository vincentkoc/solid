---
"@solidjs/web": patch
---

Split class object and array keys on HTML's ASCII whitespace so client updates can remove and restore server-rendered class tokens containing other whitespace.
