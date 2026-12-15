---
"@solidjs/web": patch
"@solidjs/babel-plugin": patch
---

Only declared stateful DOM properties use property assignment. Dynamic attributes such as `constructor` and `toString` on form and media elements now use attributes in the web runtime and the Babel compiler.
