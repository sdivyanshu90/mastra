---
"@mastra/pg": patch
---

Made PostgreSQL message imports across multiple threads faster by batching thread checks and timestamp updates.
