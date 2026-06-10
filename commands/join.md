---
description: Join the local intercom so other Claude Code sessions can talk to this one
argument-hint: "[name]"
---

Join the intercom by calling the intercom_join tool with name "$1" (if blank, omit the name so one is derived from the project directory). Then tell the user the name this session goes by and list the current peers (both are in the join result). Two lines max.

If the intercom tools are not available, the session was launched without the intercom channel — tell the user to relaunch with: claude --dangerously-load-development-channels server:intercom
