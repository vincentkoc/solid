---
"solid-js": patch
---

Keep server sources closed after their creating scope ends, including when disposal occurs during source setup or the server reuses the owner for another render.
