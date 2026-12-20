---
"@solidjs/signals": patch
---

When a held computation replaces a shown value with an error, `isPending` now reports the pending change without passing the exception to the equality function. Errors returned as values still use the configured equality.
