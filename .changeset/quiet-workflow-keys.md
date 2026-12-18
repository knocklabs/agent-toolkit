---
"@knocklabs/agent-toolkit": patch
---

Accept an optional caller-supplied idempotency key in workflow trigger tools and
forward it to the Knock API, allowing identical retries to reuse a successful
workflow run within the API's idempotency window.
