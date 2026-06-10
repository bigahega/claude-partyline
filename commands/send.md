---
description: Send an intercom message to another Claude Code session
argument-hint: "<peer> <message>"
---

Send an intercom message. In "$ARGUMENTS" the first word is the recipient (a peer name, or * for broadcast) and the rest is the message. Call intercom_send with to and message accordingly (call intercom_join first if this session has not joined). Confirm delivery in one line — the peer is woken immediately, even if idle.
