---
"@solidjs/web": patch
---

Materialize each indexed getter once when guarding a server-function result for the streaming codec. Sparse positions, shared references and integrity flags survive materialization. A failing indexed read in a deferred result uses the server-function error policy.
