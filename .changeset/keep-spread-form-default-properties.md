---
"@solidjs/babel-plugin": patch
---

Preserve `defaultValue`, `defaultChecked`, `defaultSelected`, and `defaultMuted` as DOM properties on elements with a JSX spread. This keeps form reset values and media mute defaults separate from their live state.
