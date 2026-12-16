---
"solid-js": patch
---

Share an in-flight server iterator pull across readers that reenter the producer. Replay a failed result accessor to each reader and close an iterator acquired after the last reader leaves.
