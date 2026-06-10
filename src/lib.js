import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MAX_TEXT_BYTES = 64 * 1024;
const CLI_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

export function root() {
  return process.env.INTERCOM_DIR || path.join(os.homedir(), ".claude", "intercom");
}

const busFile = () => path.join(root(), "bus.jsonl");
const sessionsDir = () => path.join(root(), "sessions");
const cursorsDir = () => path.join(root(), "cursors");

const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

function safeName(name) {
  if (typeof name !== "string" || !NAME_RE.test(name)) {
    throw new Error(`invalid session name "${name}" — use 1-32 chars: a-z 0-9 - _ (starting alphanumeric)`);
  }
  return name;
}

const sessionFile = (name) => path.join(sessionsDir(), `${safeName(name)}.json`);
const cursorFile = (name) => path.join(cursorsDir(), `${safeName(name)}.json`);

function ensure() {
  fs.mkdirSync(sessionsDir(), { recursive: true });
  fs.mkdirSync(cursorsDir(), { recursive: true });
  if (!fs.existsSync(busFile())) fs.writeFileSync(busFile(), "");
}

// Walk the parent-process chain to the `claude` CLI process that owns this
// session. Hooks and the MCP server are both descendants of it, so its pid is
// a shared identity key when no session_id is available.
export function claudePid(startPid = process.pid) {
  if (process.env.INTERCOM_NO_PIDWALK) return null;
  let pid = startPid;
  for (let i = 0; i < 20 && pid > 1; i++) {
    let out;
    try {
      out = execFileSync("ps", ["-o", "ppid=,command=", "-p", String(pid)], { encoding: "utf8" }).trim();
    } catch {
      return null;
    }
    const m = out.match(/^(\d+)\s+(.+)$/);
    if (!m) return null;
    if (path.basename(m[2].split(/\s+/)[0]) === "claude") return pid;
    pid = Number(m[1]);
  }
  return null;
}

// Pid reuse guard: a pid only proves identity together with its start time.
function pidStart(pid) {
  try {
    return execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8" }).trim() || null;
  } catch {
    return null;
  }
}

export function hasAnySessions() {
  try {
    return fs.readdirSync(sessionsDir()).some((f) => f.endsWith(".json"));
  } catch {
    return false;
  }
}

export function listSessions() {
  ensure();
  return fs
    .readdirSync(sessionsDir())
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(sessionsDir(), f), "utf8"));
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

export function isAlive(entry) {
  if (!entry.claude_pid) {
    const seen = Date.parse(entry.last_seen || "");
    return Number.isFinite(seen) && Date.now() - seen < CLI_SESSION_TTL_MS;
  }
  try {
    process.kill(entry.claude_pid, 0);
  } catch {
    return false;
  }
  if (entry.claude_pid_started) {
    const started = pidStart(entry.claude_pid);
    if (started && started !== entry.claude_pid_started) return false;
  }
  return true;
}

export function findSelf({ sessionId } = {}) {
  if (!hasAnySessions()) return null;
  const sessions = listSessions();
  if (sessionId) {
    const hit = sessions.find((s) => s.session_id === sessionId);
    if (hit) return hit;
  }
  const pid = claudePid();
  if (!pid) return null;
  const started = pidStart(pid);
  if (!started) return null;
  return sessions.find((s) => s.claude_pid === pid && s.claude_pid_started === started) || null;
}

export function join({ name, sessionId, cwd } = {}) {
  ensure();
  const wanted = name?.trim()
    ? safeName(name.trim().toLowerCase())
    : path
        .basename(cwd || process.cwd())
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "-")
        .slice(0, 32)
        .replace(/^[-_]+|[-_]+$/g, "") || "session";
  const pid = claudePid();
  const pidStarted = pid ? pidStart(pid) : null;
  const self = findSelf({ sessionId });
  const isUs = (entry) =>
    (self && entry.name === self.name) ||
    (sessionId && entry.session_id === sessionId) ||
    (pid && pidStarted && entry.claude_pid === pid && entry.claude_pid_started === pidStarted);
  const taken = (n) => {
    let cur;
    try {
      cur = JSON.parse(fs.readFileSync(sessionFile(n), "utf8"));
    } catch {
      return false;
    }
    return !isUs(cur) && isAlive(cur);
  };
  const now = new Date().toISOString();
  let finalName = wanted;
  let entry;
  for (let i = 2; ; ) {
    if (taken(finalName)) {
      finalName = `${wanted}-${i++}`;
      continue;
    }
    const file = sessionFile(finalName);
    entry = {
      name: finalName,
      session_id: sessionId || self?.session_id || null,
      claude_pid: pid,
      claude_pid_started: pidStarted,
      cwd: cwd || process.cwd(),
      joined_at: self?.joined_at || now,
      last_seen: now,
    };
    const payload = JSON.stringify(entry, null, 2) + "\n";
    if (self && self.name === finalName) {
      fs.writeFileSync(file, payload);
      break;
    }
    if (!self) {
      fs.writeFileSync(cursorFile(finalName), JSON.stringify({ offset: fs.statSync(busFile()).size }));
    }
    if (fs.existsSync(file)) {
      // re-check right before displacing: only a claim that is still dead,
      // corrupt, or our own stale file may be removed
      let cur = null;
      try {
        cur = JSON.parse(fs.readFileSync(file, "utf8"));
      } catch {}
      if (cur && cur.name && !isUs(cur) && isAlive(cur)) continue;
      fs.rmSync(file, { force: true });
    }
    try {
      fs.writeFileSync(file, payload, { flag: "wx" });
      break;
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
    }
  }
  if (self && self.name !== finalName) {
    fs.rmSync(sessionFile(self.name), { force: true });
    try {
      fs.renameSync(cursorFile(self.name), cursorFile(finalName));
    } catch {}
  }
  return entry;
}

export function touch(entry, { sessionId } = {}) {
  const updated = {
    ...entry,
    session_id: entry.session_id || sessionId || null,
    last_seen: new Date().toISOString(),
  };
  if (entry.claude_pid && !isAlive(entry)) {
    const pid = claudePid();
    if (pid) {
      updated.claude_pid = pid;
      updated.claude_pid_started = pidStart(pid);
    }
  }
  fs.writeFileSync(sessionFile(entry.name), JSON.stringify(updated, null, 2) + "\n");
  return updated;
}

export function leave(name) {
  fs.rmSync(sessionFile(name), { force: true });
  fs.rmSync(cursorFile(name), { force: true });
}

export function peerList(me) {
  return listSessions()
    .filter((s) => s.name !== me)
    .map((s) => ({ name: s.name, cwd: s.cwd, online: isAlive(s), last_seen: s.last_seen }));
}

export function send({ from, to, text, replyTo } = {}) {
  ensure();
  safeName(from);
  const body = String(text ?? "").trim();
  if (!body) throw new Error("empty message");
  const bytes = Buffer.byteLength(body);
  if (bytes > MAX_TEXT_BYTES) {
    throw new Error(`message too large (${bytes} bytes > ${MAX_TEXT_BYTES}) — share a file path instead of file contents`);
  }
  if (to !== "*") {
    const sessions = listSessions();
    const target = sessions.find((s) => s.name === to);
    if (!target) {
      const online = sessions.filter((s) => s.name !== from && isAlive(s)).map((s) => s.name);
      throw new Error(
        `no session named "${to}" on the intercom${online.length ? ` — online: ${online.join(", ")}` : " — no peers online"}`
      );
    }
    if (!isAlive(target)) {
      throw new Error(`"${to}" looks offline (claude process ${target.claude_pid} is gone)`);
    }
  }
  const msg = {
    id: `m_${crypto.randomBytes(6).toString("hex")}`,
    ts: new Date().toISOString(),
    from,
    to,
    text: body,
    ...(replyTo ? { reply_to: replyTo } : {}),
  };
  let payload = JSON.stringify(msg) + "\n";
  // Self-heal a torn tail left by a crashed writer: never merge into it.
  const size = fs.statSync(busFile()).size;
  if (size > 0) {
    const fd = fs.openSync(busFile(), "r");
    const last = Buffer.alloc(1);
    try {
      fs.readSync(fd, last, 0, 1, size - 1);
    } finally {
      fs.closeSync(fd);
    }
    if (last[0] !== 0x0a) payload = "\n" + payload;
  }
  fs.appendFileSync(busFile(), payload);
  return msg;
}

// Read without consuming: returns up to `limit` deliverable messages (oldest
// first), the count still queued behind them, and a commit() that advances the
// cursor exactly past what was returned. Callers commit only after the
// delivery payload is durably written, so a crash mid-delivery redelivers
// instead of losing messages.
export function peekNew(name, { limit = Infinity } = {}) {
  ensure();
  safeName(name);
  let offset = 0;
  try {
    const parsed = JSON.parse(fs.readFileSync(cursorFile(name), "utf8")).offset;
    if (Number.isSafeInteger(parsed) && parsed >= 0) offset = parsed;
  } catch {}
  const size = fs.statSync(busFile()).size;
  if (size < offset) offset = 0;
  const none = { messages: [], queued: 0, commit: () => {} };
  if (size === offset) return none;
  const buf = Buffer.alloc(size - offset);
  const fd = fs.openSync(busFile(), "r");
  try {
    fs.readSync(fd, buf, 0, buf.length, offset);
  } finally {
    fs.closeSync(fd);
  }
  // Only consume up to the last complete line; a concurrent append may have
  // landed a partial line past it.
  const end = buf.lastIndexOf(0x0a);
  if (end === -1) return none;
  const messages = [];
  let queued = 0;
  let consumed = 0;
  let pos = 0;
  while (pos <= end) {
    const nl = buf.indexOf(0x0a, pos);
    const line = buf.subarray(pos, nl).toString("utf8");
    pos = nl + 1;
    let msg = null;
    if (line) {
      try {
        msg = JSON.parse(line);
      } catch {}
    }
    const deliverable = msg && msg.from !== name && (msg.to === name || msg.to === "*");
    if (messages.length < limit) {
      consumed = pos;
      if (deliverable) messages.push(msg);
    } else if (deliverable) {
      queued++;
    }
  }
  const target = offset + consumed;
  const commit = () => {
    let current = 0;
    try {
      const parsed = JSON.parse(fs.readFileSync(cursorFile(name), "utf8")).offset;
      if (Number.isSafeInteger(parsed) && parsed >= 0) current = parsed;
    } catch {}
    let busSize = 0;
    try {
      busSize = fs.statSync(busFile()).size;
    } catch {}
    if (current > busSize) current = 0;
    if (target > current) fs.writeFileSync(cursorFile(name), JSON.stringify({ offset: target }));
  };
  return { messages, queued, commit };
}

export function readNew(name) {
  const { messages, commit } = peekNew(name);
  commit();
  return messages;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function waitFor(name, { timeoutMs = 55_000, predicate, pollMs = 300 } = {}) {
  const deadline = Date.now() + timeoutMs;
  const all = [];
  while (true) {
    const fresh = readNew(name);
    all.push(...fresh);
    if (predicate ? fresh.some(predicate) : fresh.length) return all;
    if (Date.now() >= deadline) return all;
    await sleep(pollMs);
  }
}

export async function request({ from, to, text, timeoutMs = 110_000 }) {
  const sent = send({ from, to, text });
  const matches = (m) => m.reply_to === sent.id && (to === "*" || m.from === to);
  const received = await waitFor(from, { timeoutMs, predicate: matches });
  const reply = received.find(matches) || null;
  return { sent, reply, others: received.filter((m) => m !== reply) };
}

export function findMessage(id) {
  ensure();
  const size = fs.statSync(busFile()).size;
  const start = Math.max(0, size - 1_048_576);
  const buf = Buffer.alloc(size - start);
  const fd = fs.openSync(busFile(), "r");
  try {
    fs.readSync(fd, buf, 0, buf.length, start);
  } finally {
    fs.closeSync(fd);
  }
  for (const line of buf.toString("utf8").split("\n")) {
    if (!line.includes(id)) continue;
    try {
      const msg = JSON.parse(line);
      if (msg.id === id) return msg;
    } catch {}
  }
  return null;
}

export function formatMessages(msgs, { maxLen = 2000 } = {}) {
  return msgs
    .map((m) => {
      const body =
        m.text.length > maxLen
          ? `${m.text.slice(0, maxLen)}\n… [truncated — full text for ${m.id} is in ${busFile()}]`
          : m.text;
      return `[intercom] from ${m.from}${m.to === "*" ? " (broadcast)" : ""} at ${m.ts}${m.reply_to ? ` (reply to ${m.reply_to})` : ""} — id ${m.id}:\n"""\n${body}\n"""`;
    })
    .join("\n\n");
}

export function formatDelivery(messages, { queued = 0, maxLen = 2000 } = {}) {
  const note = queued
    ? `\n\n(${queued} more message(s) queued — they arrive at the next wake or turn end, or drain them now with intercom_inbox)`
    : "";
  return formatMessages(messages, { maxLen }) + note;
}
