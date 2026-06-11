# ☎️ claude-partyline

**Your Claude Code sessions can talk to each other. Even the ones that are asleep.**

You have three terminals open. Three Claude sessions, three codebases, zero awareness of each other. The backend session knows which port the API runs on. The frontend session is about to guess wrong — *again*.

Pick up the party line:

```
terminal A (~/work/api)              terminal B (~/work/frontend)
> /partyline:join api                > /partyline:join web
  (idle, minding its own business)   > ask api what port the dev server uses

  ☎️  wakes up — no keystrokes,
      no polling, no files
  reads its own config, replies        ← api replied: 8080
```

The idle session **wakes itself up**. Answers from its own project context. Goes back to sleep. Nobody copy-pastes anything between terminals ever again.

## How

No daemon. No message files. No polling loops.

Each session runs a tiny MCP server that doubles as a [channel](https://code.claude.com/docs/en/channels-reference) — Claude Code's push pipe into a live session. Joining claims a Unix domain socket in `~/.claude/partyline/`; a living socket *is* the roster. Sending connects to the peer's socket, and the peer's server injects the message as a channel event — which starts a turn, even at an idle prompt.

Messages are treated as **untrusted input**: a peer asking your session to do something destructive gets relayed to you, not obeyed. Verified by adversarial review and live tests.

## Install

```bash
claude plugin marketplace add bigahega/claude-partyline
claude plugin install partyline@claude-partyline
```

No clone, no paths — the plugin bundles its own server. **One requirement**: a session that should be woken by messages must be launched with the channel flag:

```bash
claude --dangerously-load-development-channels plugin:partyline@claude-partyline
```

Channels are a research preview and community channels aren't allowlisted yet, so that flag (and its confirmation prompt) is the cover charge until they graduate. Forget it and the tools still work — you just lose the instant idle wake. (Claude Code ≥ 2.1.80, claude.ai or Console login.)

## On the line

| | |
| --- | --- |
| `/partyline:join [name]` | pick up — name defaults to the directory |
| `/partyline:peers` | who's on the line |
| `/partyline:send <peer> <msg>` | say something (`*` broadcasts) |
| `/partyline:request <peer> <q>` | ask and block until they answer |
| `/partyline:leave` | hang up |

Claude gets the same verbs as tools (`partyline_send`, `partyline_request`, …) and uses them on its own when you say things like *"ask the api session"*. Humans can heckle from a fourth terminal: `node src/cli.js send api "ship it" --as boss`.

**Need a private call?** Join a different line: `/partyline:join api deploy` puts you in room `deploy` — separate roster, separate broadcasts, separate namespace. The default line is `main`. Multiple party lines, because of course.

## Fine print

Sends to absent peers fail fast — it's a phone call, not a mailbox. Everything lives in memory; the only thing on disk is the sockets. 64 KB per message. One machine, one user, by design.

*Built with Claude Code, reviewed by Codex, named by committee.* MIT.
