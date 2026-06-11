---
description: Join the local partyline so other Claude Code sessions can talk to this one
argument-hint: "[name] [line]"
---

Join the partyline by calling the partyline_join tool with name "$1" (if blank, omit the name so one is derived from the project directory) and line "$2" (if blank, omit it — the default line is main). Then tell the user the name and line this session is on and list the current peers (all are in the join result). Two lines max.

If the partyline tools are not available, the session was launched without the partyline channel — tell the user to relaunch with: claude --dangerously-load-development-channels server:partyline
