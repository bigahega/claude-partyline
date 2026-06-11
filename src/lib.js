import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

export const MAX_TEXT_BYTES = 64 * 1024;
export const DEFAULT_LINE = "main";

export function rootDir() {
  return process.env.PARTYLINE_DIR || path.join(os.homedir(), ".claude", "partyline");
}

const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const LINE_RE = /^[a-z0-9][a-z0-9_-]{0,15}$/;
const ID_RE = /^m_[0-9a-f]{1,32}$/;

export function safeName(name) {
  if (typeof name !== "string" || !NAME_RE.test(name)) {
    throw new Error(`invalid session name "${name}" — use 1-32 chars: a-z 0-9 - _ (starting alphanumeric)`);
  }
  return name;
}

export function safeLine(line) {
  if (typeof line !== "string" || !LINE_RE.test(line)) {
    throw new Error(`invalid line name "${line}" — use 1-16 chars: a-z 0-9 - _ (starting alphanumeric)`);
  }
  return line;
}

const lineDir = (line) => path.join(rootDir(), safeLine(line));

export const sockPath = (line, name) => path.join(lineDir(line), `${safeName(name)}.sock`);

export function ensureDir(line) {
  fs.mkdirSync(lineDir(line), { recursive: true, mode: 0o700 });
}

export function deriveName(cwd) {
  return (
    path
      .basename(cwd)
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .slice(0, 32)
      .replace(/^[-_]+|[-_]+$/g, "") || "session"
  );
}

export function outgoing({ from, to, text, replyTo }) {
  safeName(from);
  const body = String(text ?? "").trim();
  if (!body) throw new Error("empty message");
  const bytes = Buffer.byteLength(body);
  if (bytes > MAX_TEXT_BYTES) {
    throw new Error(`message too large (${bytes} bytes > ${MAX_TEXT_BYTES}) — share a file path instead of file contents`);
  }
  return {
    id: `m_${crypto.randomBytes(6).toString("hex")}`,
    ts: new Date().toISOString(),
    from,
    ...(to ? { to } : {}),
    text: body,
    ...(replyTo ? { reply_to: replyTo } : {}),
  };
}

export function validateIncoming(req, myName) {
  safeName(req.from);
  if (req.from === myName) throw new Error("refusing a message from myself");
  const body = String(req.text ?? "").trim();
  if (!body) throw new Error("empty message");
  if (Buffer.byteLength(body) > MAX_TEXT_BYTES) throw new Error("message too large");
  return {
    id: typeof req.id === "string" && ID_RE.test(req.id) ? req.id : `m_${crypto.randomBytes(6).toString("hex")}`,
    ts: new Date().toISOString(),
    from: req.from,
    to: myName,
    text: body,
    ...(typeof req.reply_to === "string" && ID_RE.test(req.reply_to) ? { reply_to: req.reply_to } : {}),
  };
}

function lineClient(line, name, payload, { timeoutMs = 3000 } = {}) {
  return new Promise((resolve, reject) => {
    let sock;
    try {
      sock = net.createConnection(sockPath(line, name));
    } catch (err) {
      return reject(err);
    }
    const timer = setTimeout(() => {
      sock.destroy();
      reject(new Error(`"${name}" did not respond within ${timeoutMs}ms`));
    }, timeoutMs);
    let buf = "";
    sock.on("connect", () => sock.write(JSON.stringify(payload) + "\n"));
    sock.on("data", (d) => {
      buf += d;
      if (buf.length > 8192) {
        clearTimeout(timer);
        sock.destroy();
        return reject(new Error(`oversized response from "${name}"`));
      }
      const nl = buf.indexOf("\n");
      if (nl === -1) return;
      clearTimeout(timer);
      sock.end();
      try {
        resolve(JSON.parse(buf.slice(0, nl)));
      } catch {
        reject(new Error(`bad response from "${name}"`));
      }
    });
    sock.on("error", (err) => {
      clearTimeout(timer);
      if (err.code === "ECONNREFUSED") {
        try {
          fs.unlinkSync(sockPath(line, name));
        } catch {}
      }
      if (err.code === "ECONNREFUSED" || err.code === "ENOENT") {
        reject(new Error(`"${name}" is not on this line (no live session)`));
      } else {
        reject(err);
      }
    });
  });
}

export async function sendTo(line, name, msg, opts) {
  const ack = await lineClient(line, name, msg, opts);
  if (!ack.ok) throw new Error(ack.error || `"${name}" rejected the message`);
  return ack;
}

export async function probe(line, name) {
  try {
    const ack = await lineClient(line, name, { kind: "ping" }, { timeoutMs: 800 });
    return ack.ok ? ack : null;
  } catch {
    return null;
  }
}

export async function peers(line) {
  ensureDir(line);
  const names = fs
    .readdirSync(lineDir(line))
    .filter((f) => f.endsWith(".sock"))
    .map((f) => f.slice(0, -5))
    .filter((n) => NAME_RE.test(n));
  const out = [];
  for (const name of names) {
    const info = await probe(line, name);
    if (info) out.push({ name, cwd: info.cwd || "?" });
  }
  return out;
}

export async function claimSocket(line, wanted, makeHandler) {
  ensureDir(line);
  const base = safeName(wanted);
  let name = base;
  for (let i = 2; i <= 50; i++) {
    const srv = net.createServer(makeHandler(name));
    try {
      await new Promise((resolve, reject) => {
        srv.once("error", reject);
        srv.listen(sockPath(line, name), resolve);
      });
      return { name, server: srv };
    } catch (err) {
      srv.close();
      if (err.code !== "EADDRINUSE") throw err;
      const suffix = `-${i}`;
      const suffixed = `${base.slice(0, 32 - suffix.length)}${suffix}`;
      if (await probe(line, name)) {
        name = suffixed;
      } else {
        try {
          fs.unlinkSync(sockPath(line, name));
        } catch {
          name = suffixed;
        }
      }
    }
  }
  throw new Error(`could not claim a name for "${base}" on line "${line}"`);
}

export function formatMessages(msgs, { maxLen = 8000 } = {}) {
  return msgs
    .map((m) => {
      const body = m.text.length > maxLen ? `${m.text.slice(0, maxLen)}\n… [truncated]` : m.text;
      return `[partyline] from ${m.from} at ${m.ts}${m.reply_to ? ` (reply to ${m.reply_to})` : ""} — id ${m.id}:\n"""\n${body}\n"""`;
    })
    .join("\n\n");
}
