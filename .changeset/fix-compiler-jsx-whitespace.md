---
"@solidjs/compiler": patch
---

Match Babel's whitespace handling in JSX text, including byte-order marks and next-line characters next to dynamic children. Recognize whitespace character references when lowering a `Show` with a function child.
