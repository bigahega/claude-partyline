---
description: Ask another session a question and wait for its reply
argument-hint: "<peer> <question>"
---

In "$ARGUMENTS" the first word is the peer name, the rest is the question. Call intercom_request with that to and message (if this session has not joined yet, call intercom_join first with session_id "${CLAUDE_SESSION_ID}"). Report the reply verbatim, or if none came, relay the timeout advice from the tool result.
