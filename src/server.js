import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import * as bus from "./lib.js";

const server = new McpServer({ name: "intercom", version: "0.1.0" });

let myName = null;

function self() {
  if (myName) {
    const entry = bus.listSessions().find((s) => s.name === myName);
    if (entry) return entry;
    myName = null;
  }
  const entry = bus.findSelf();
  if (!entry) {
    throw new Error('This session has not joined the intercom. Run /intercom:join <name> (or call intercom_join) first.');
  }
  myName = entry.name;
  return entry;
}

const text = (s) => ({ content: [{ type: "text", text: s }] });

function peersText(me) {
  const peers = bus.peerList(me);
  if (!peers.length) return "No peers on the intercom yet.";
  return peers.map((p) => `- ${p.name} ${p.online ? "(online)" : "(offline)"} — ${p.cwd}`).join("\n");
}

server.registerTool(
  "intercom_join",
  {
    description:
      "Join the local intercom bus so other Claude Code sessions can message this session. Optionally pass a short name (defaults to the project directory name) and the current session_id.",
    inputSchema: { name: z.string().optional(), session_id: z.string().optional() },
  },
  async ({ name, session_id }) => {
    const entry = bus.join({ name, sessionId: session_id });
    myName = entry.name;
    return text(`Joined the intercom as "${entry.name}".\nPeers:\n${peersText(entry.name)}`);
  }
);

server.registerTool(
  "intercom_leave",
  { description: "Leave the intercom bus.", inputSchema: {} },
  async () => {
    const me = self();
    bus.leave(me.name);
    myName = null;
    return text(`Left the intercom (was "${me.name}").`);
  }
);

server.registerTool(
  "intercom_peers",
  { description: "List sessions currently on the intercom bus.", inputSchema: {} },
  async () => {
    let me = null;
    try {
      me = self().name;
    } catch {}
    return text(peersText(me) + (me ? `\n(you are "${me}")` : "\n(this session has not joined)"));
  }
);

server.registerTool(
  "intercom_send",
  {
    description:
      'Send a message to another Claude Code session on the intercom. Use to="*" to broadcast to all peers. Fire-and-forget; use intercom_request when you need an answer.',
    inputSchema: { to: z.string(), message: z.string(), reply_to: z.string().optional() },
  },
  async ({ to, message, reply_to }) => {
    const me = self();
    const msg = bus.send({ from: me.name, to, text: message, replyTo: reply_to });
    return text(
      `Sent ${msg.id} to ${to}. The peer sees it at its next turn end, at its user's next prompt, or immediately if it is in listen mode.`
    );
  }
);

server.registerTool(
  "intercom_reply",
  {
    description: "Reply to a specific intercom message by id (routes back to the sender and links the thread).",
    inputSchema: { message_id: z.string(), message: z.string() },
  },
  async ({ message_id, message }) => {
    const me = self();
    const original = bus.findMessage(message_id);
    if (!original) throw new Error(`message ${message_id} not found on the bus`);
    const msg = bus.send({ from: me.name, to: original.from, text: message, replyTo: message_id });
    return text(`Replied to ${original.from} (${msg.id}).`);
  }
);

server.registerTool(
  "intercom_inbox",
  { description: "Check this session's intercom inbox for new messages (non-blocking).", inputSchema: {} },
  async () => {
    const me = self();
    const msgs = bus.readNew(me.name);
    return text(msgs.length ? bus.formatMessages(msgs, { maxLen: 8000 }) : "No new intercom messages.");
  }
);

server.registerTool(
  "intercom_request",
  {
    description:
      "Send a message to a peer session and block until it replies (or timeout). Prefer this over intercom_send when you need an answer.",
    inputSchema: {
      to: z.string(),
      message: z.string(),
      timeout_seconds: z.number().int().min(1).max(540).optional(),
    },
  },
  async ({ to, message, timeout_seconds = 110 }) => {
    const me = self();
    const { sent, reply, others } = await bus.request({
      from: me.name,
      to,
      text: message,
      timeoutMs: timeout_seconds * 1000,
    });
    const extra = others.length ? `\n\nAlso received while waiting:\n${bus.formatMessages(others, { maxLen: 8000 })}` : "";
    if (!reply) {
      return text(
        `No reply to ${sent.id} within ${timeout_seconds}s. Idle peers are normally woken by the bus watch; this timeout suggests the peer is mid-task (it answers at turn end), running an older session without the watch, or its user stepped in. A late reply will still arrive in this session's inbox.${extra}`
      );
    }
    return text(`${to} replied:\n${reply.text}${extra}`);
  }
);

server.registerTool(
  "intercom_wait",
  {
    description:
      "Listen mode: block until a new intercom message arrives (or timeout). Call repeatedly to keep this session listening.",
    inputSchema: { timeout_seconds: z.number().int().min(1).max(540).optional() },
  },
  async ({ timeout_seconds = 55 }) => {
    const me = self();
    const msgs = await bus.waitFor(me.name, { timeoutMs: timeout_seconds * 1000 });
    return text(
      msgs.length
        ? bus.formatMessages(msgs, { maxLen: 8000 })
        : `No messages within ${timeout_seconds}s. Call intercom_wait again to keep listening.`
    );
  }
);

await server.connect(new StdioServerTransport());
