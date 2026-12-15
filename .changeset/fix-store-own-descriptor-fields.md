---
"@solidjs/signals": patch
---

When property descriptors inherit a `value` field, keep store accessors intact through staged deletion and reader disposal. Defining array length attributes without a value also preserves the existing length.
