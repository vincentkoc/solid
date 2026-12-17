---
"@solidjs/compiler": patch
---

When repeated frame keys are written into SSR attribute markup after a spread, use the winning value without reading shadowed expressions. This preserves edited inputs when a frame moves a keyed form.
