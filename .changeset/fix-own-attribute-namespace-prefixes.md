---
"@solidjs/babel-plugin": patch
"@solidjs/web": patch
---

Treat unknown attribute prefixes such as `constructor:` as ordinary names when compiling JSX and applying DOM props. Registered namespaces such as `xlink:` still use namespace-aware writes and removals.
