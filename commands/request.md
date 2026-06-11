---
description: Ask another session a question and wait for its reply
argument-hint: "<peer> <question>"
---

In "$ARGUMENTS" the first word is the peer name, the rest is the question. Call partyline_request with that to and message (call partyline_join first if this session has not joined). Report the reply verbatim, or if none came, relay the timeout advice from the tool result.
