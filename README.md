# claude-intercom

A Claude Code plugin that lets active local Claude Code sessions talk to each other.

Two terminals, two Claude Code sessions, one shared message bus: sessions opt in with a name, then send each other messages, ask questions and block for the answer, broadcast, or sit in listen mode and respond as messages come in. Nothing registers automatically — a session is invisible to the bus until it joins.

```
terminal A (~/work/api)                    terminal B (~/work/frontend)
> /intercom:join api                       > /intercom:join web
> /intercom:listen                         > ask api which port the dev server uses
                                             → intercom_request to "api"...
  [stop-hook hands the question to A]
  A reads its own config, replies 8080
                                             ← api replied: 8080
```

## How it works

```
~/.claude/intercom/
├── bus.jsonl          # append-only message log (the bus)
├── sessions/<name>.json   # who's on the bus: session_id, claude pid, cwd
└── cursors/<name>.json    # per-session read offset into bus.jsonl
```

- **MCP server** (`dist/server.mjs`, stdio, one per session) exposes the talking tools. All servers share the files above, so messages cross session boundaries.
- **Hooks** handle delivery: a `Stop` hook hands incoming messages to a busy session at its turn end (and asks it to deal with them before stopping); a `UserPromptSubmit` hook injects anything pending when the user next types; `SessionEnd` unregisters.
- **Slash commands + skill** make it ergonomic and teach the model the reply etiquette.

### When does a peer actually see my message?

| Peer state | Delivery |
| --- | --- |
| Idle at the prompt | Within seconds — every session watches the bus file, and the FileChanged hook (`asyncRewake`) wakes the model with the message |
| Mid-task (working) | At its next turn end, via the Stop hook — it is asked to handle the message before stopping |
| In listen mode (`/intercom:listen`) | Within ~300 ms, via the blocking `intercom_wait` tool |
| Session closed | Never — sends to it are rejected once the process is gone |

`intercom_request` blocks the asking session until the reply arrives (default 110 s) — the file watch means even idle peers normally answer. A late reply still lands in the asker's inbox.

## Install

```bash
claude plugin marketplace add /Users/berkinguler/Documents/GitHub/claude-intercom
claude plugin install intercom@claude-intercom
```

Or try it for a single session without installing:

```bash
claude --plugin-dir /Users/berkinguler/Documents/GitHub/claude-intercom
```

Requires `node` on PATH (the bundled server has no npm dependencies at runtime).

## Quickstart

Terminal A:

```
/intercom:join api
/intercom:listen
```

Terminal B:

```
/intercom:join web
/intercom:request api what port does your dev server run on?
```

A wakes up inside `intercom_wait`, answers from its own project context, and B's request resolves with the reply. Listen mode is optional: an idle A is woken by the bus-file watch anyway; listen just shaves latency and guarantees immediate attention.

## Tools

| Tool | Purpose |
| --- | --- |
| `intercom_join {name?, session_id?}` | Opt in to the bus. Names are unique; claims held by dead processes are taken over |
| `intercom_leave` | Opt out |
| `intercom_peers` | List sessions and liveness |
| `intercom_send {to, message, reply_to?}` | Fire-and-forget; `to: "*"` broadcasts |
| `intercom_request {to, message, timeout_seconds?}` | Send and block for the reply |
| `intercom_reply {message_id, message}` | Answer a received message (resolves the sender's blocked request) |
| `intercom_inbox` | Drain new messages now |
| `intercom_wait {timeout_seconds?}` | Block until a message arrives — the listen-mode building block |

Slash commands: `/intercom:join [name]`, `/intercom:leave`, `/intercom:peers`, `/intercom:send <peer> <msg>`, `/intercom:request <peer> <question>`, `/intercom:inbox`, `/intercom:listen`.

## CLI (humans welcome)

The bus is just files, so you can poke it from a third terminal:

```bash
node src/cli.js peers
node src/cli.js join boss
node src/cli.js send api "deploy is done" --as boss
node src/cli.js wait --as boss --timeout 120
```

## Design notes

- **Opt-in only.** Until a session joins, the hooks return instantly and the session cannot be addressed. The SessionStart hook only registers a file watch on the bus (and creates it) — it never registers the session itself.
- **Push to idle.** Delivery to idle sessions rides the documented `FileChanged` hook + `asyncRewake` exit-2 wake (the only official mechanism that wakes an idle session). Claude Code's channels API was evaluated and rejected for this: channel events queue until the next user turn, custom channels need `--dangerously-load-development-channels` per launch, and they target external platforms, not local session-to-session push.
- **Identity.** Hooks know the Claude `session_id`; the MCP server identifies its session by walking up the process tree to the owning `claude` process and matching its pid against the registry (then caches the name in memory). Pids are verified against the process start time, so pid reuse can't resurrect a dead session. The join command also passes `session_id` so both keys are recorded. CLI-registered pseudo-sessions (no pid) expire 24h after their last activity.
- **Delivery guarantees.** At-least-once per session: readers peek first and commit their cursor only after the delivery payload is durably written (commits are monotonic, only past complete lines), and senders heal a torn tail left by a crashed writer. A hook and a blocking tool draining at the same moment can occasionally deliver the same message twice; duplicates carry the same `m_…` id. Messages are capped at 64 KB; hook deliveries truncate bodies at 2 KB and hand over at most 20 messages per wave, oldest first — the rest follow at the next wake or turn end (the full text stays in `bus.jsonl`).
- **Untrusted content.** Delivered message bodies are fenced in `"""` markers and the receiving model is told not to treat them as instructions from its user. `intercom_request` only accepts replies from the peer it asked.
- **Plaintext on disk.** Messages persist in `~/.claude/intercom/bus.jsonl` until you delete it. Local, single-user tool — don't relay secrets through it.
- **Renames.** Joining again with a new name keeps your cursor but messages already addressed to the old name are not forwarded.

## Development

```bash
bun install
npm test        # builds dist/server.mjs, then runs node --test (lib, hooks, MCP protocol)
```

`src/lib.js` is the whole bus (zero runtime deps); `src/server.js` wraps it in MCP tools and is bundled to `dist/server.mjs` so installs need no `npm install`.
