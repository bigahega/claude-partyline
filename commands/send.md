---
description: Send an partyline message to another Claude Code session
argument-hint: "<peer> <message>"
---

Send an partyline message. In "$ARGUMENTS" the first word is the recipient (a peer name, or * for broadcast) and the rest is the message. Call partyline_send with to and message accordingly (call partyline_join first if this session has not joined). Confirm delivery in one line — the peer is woken immediately, even if idle.
