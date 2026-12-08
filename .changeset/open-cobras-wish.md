---
"@mastra/pg": patch
---

Made PostgreSQL dataset bulk deletes faster by closing item versions and writing their deletion records in one statement.
