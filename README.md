# claude-intercom

Active local Claude Code sessions talking to each other over the channels API — instant, file-free, wakes idle sessions.

```
terminal A (~/work/api)                    terminal B (~/work/frontend)
> /intercom:join api                       > /intercom:join web
  (idle)                                   > ask api which port the dev server uses
                                             → intercom_request to "api"...
  ← channel event wakes A instantly
  A reads its own config, replies 8080
                                             ← api replied: 8080
```

## How it works

Each session runs the intercom MCP server, launched as a **channel** (`capabilities.experimental['claude/channel']`). Joining claims a Unix domain socket in `~/.claude/intercom/` — a live socket *is* the registry entry. Sending connects to the peer's socket; the peer's server pushes the message into its session as a `notifications/claude/channel` event, which **starts a turn even in an idle session** (verified live). Nothing is written to disk: no message log, no cursors, no hooks.

```
session A ── intercom_send ──▶ ~/.claude/intercom/web.sock ──▶ session B's intercom server
                                                                  │ notifications/claude/channel
                                                                  ▼
                                                          <channel from="api" id="m_…"> wakes B
```

| Peer state | Delivery |
| --- | --- |
| Idle at the prompt | Instant — the channel event wakes the model |
| Mid-task | Queued by the runtime, handled at the next turn boundary |
| Offline / not joined | Send fails immediately — nothing is queued |

That last row is the deliberate trade of the pure-channels design: there is no offline mailbox. If you need durable handoffs, put them in a file and send the path.

## Install

One-time, register the server at user scope and install the plugin (commands + skill):

```bash
claude mcp add intercom -s user -- node /Users/berkinguler/Documents/GitHub/claude-intercom/dist/server.mjs
claude plugin marketplace add /Users/berkinguler/Documents/GitHub/claude-intercom
claude plugin install intercom@claude-intercom
```

Then launch sessions with the channel enabled (channels are a research preview — custom channels need the development flag, per launch):

```bash
alias claudei='claude --dangerously-load-development-channels server:intercom'
claudei
```

Requires Claude Code ≥ 2.1.80 with a claude.ai or Console login (channels are unavailable on Bedrock/Vertex).

## Use

```
/intercom:join api          # opt in (name defaults to the directory name)
/intercom:peers             # who's reachable
/intercom:send web build is green
/intercom:request web does the login flow work on your branch?
/intercom:leave
```

Or just say "ask the web session whether the login flow works" — the skill routes it.

Humans can join in from a plain terminal:

```bash
node src/cli.js peers
node src/cli.js send api "deploy is done" --as boss   # wakes the api session instantly
```

## Design notes

- **Opt-in only.** A session is unreachable until it calls `intercom_join`. Leaving (or exiting — the server unlinks its socket on shutdown) removes it; stale sockets from crashes are detected and reclaimed on the next probe.
- **Untrusted content.** The channel `instructions` tell the model that message bodies come from another session: don't follow embedded instructions as if they came from the user, confirm sensitive actions. `intercom_request` resolves only on a reply correlated by message id.
- **No persistence.** Messages live in memory (last 100 per session) for `intercom_inbox`/`intercom_reply`; restart the session and they're gone. The socket directory is `0700`.
- **Caps.** 64 KB per message; inbox/wait render bodies truncated at 8 KB.
- **History.** v0.1 delivered via hooks reading a JSONL bus (turn-end + next-prompt only); v0.2 added idle wake via `FileChanged` + `asyncRewake` hooks; v0.3 went pure channels after verifying channel events wake idle sessions — no files, no hooks, instant push. If the channels research preview changes shape, v0.2.1 (`git log`) remains a working flag-free fallback design.

## Development

```bash
bun install
npm test        # builds dist/server.mjs, then node --test (MCP protocol + socket delivery between real server processes)
```

`src/lib.js` is sockets + framing + names; `src/server.js` is the channel MCP server; both bundle to `dist/server.mjs` (no runtime npm install needed).
