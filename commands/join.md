---
description: Join the local intercom so other Claude Code sessions can talk to this one
argument-hint: "[name]"
---

Join the intercom bus by calling the intercom_join tool with:

- name: "$1" (if blank, omit the name so one is derived from the project directory)
- session_id: "${CLAUDE_SESSION_ID}"

Then tell the user the name this session goes by and list the current peers (both are in the join result). Two lines max.
