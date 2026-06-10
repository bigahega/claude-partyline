import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

const SERVER = path.join(import.meta.dirname, "..", "dist", "server.mjs");

class Client {
  constructor(dir) {
    this.proc = spawn("node", [SERVER], {
      env: { ...process.env, INTERCOM_DIR: dir, INTERCOM_NO_PIDWALK: "1" },
      stdio: ["pipe", "pipe", "inherit"],
    });
    this.buf = "";
    this.pending = new Map();
    this.nextId = 1;
    this.proc.stdout.on("data", (d) => {
      this.buf += d;
      let nl;
      while ((nl = this.buf.indexOf("\n")) !== -1) {
        const line = this.buf.slice(0, nl);
        this.buf = this.buf.slice(nl + 1);
        if (!line.trim()) continue;
        const msg = JSON.parse(line);
        if (msg.id && this.pending.has(msg.id)) {
          this.pending.get(msg.id)(msg);
          this.pending.delete(msg.id);
        }
      }
    });
  }

  rpc(method, params) {
    const id = this.nextId++;
    const p = new Promise((resolve) => this.pending.set(id, resolve));
    this.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    return p;
  }

  notify(method, params) {
    this.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
  }

  async init() {
    await this.rpc("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "smoke", version: "0.0.0" },
    });
    this.notify("notifications/initialized", {});
  }

  async call(name, args = {}) {
    const res = await this.rpc("tools/call", { name, arguments: args });
    return res.result;
  }

  kill() {
    this.proc.kill();
  }
}

let dir;
let alice;
let bob;

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "intercom-mcp-"));
  alice = new Client(dir);
  bob = new Client(dir);
  await alice.init();
  await bob.init();
});

after(() => {
  alice.kill();
  bob.kill();
});

test("lists the eight intercom tools", async () => {
  const res = await alice.rpc("tools/list", {});
  const names = res.result.tools.map((t) => t.name).sort();
  assert.deepEqual(names, [
    "intercom_inbox",
    "intercom_join",
    "intercom_leave",
    "intercom_peers",
    "intercom_reply",
    "intercom_request",
    "intercom_send",
    "intercom_wait",
  ]);
});

test("tools error helpfully before joining", async () => {
  const res = await bob.call("intercom_inbox");
  assert.equal(res.isError, true);
  assert.match(res.content[0].text, /has not joined/);
});

test("join, send, inbox, reply round-trip", async () => {
  const j1 = await alice.call("intercom_join", { name: "alice", session_id: "mcp-a" });
  assert.match(j1.content[0].text, /Joined the intercom as "alice"/);
  const j2 = await bob.call("intercom_join", { name: "bob", session_id: "mcp-b" });
  assert.match(j2.content[0].text, /as "bob"/);
  assert.match(j2.content[0].text, /alice/);

  const sent = await alice.call("intercom_send", { to: "bob", message: "what branch are you on?" });
  assert.match(sent.content[0].text, /Sent m_/);

  const inbox = await bob.call("intercom_inbox");
  assert.match(inbox.content[0].text, /what branch are you on\?/);
  const id = inbox.content[0].text.match(/id (m_[0-9a-f]+)/)[1];

  const replied = await bob.call("intercom_reply", { message_id: id, message: "main" });
  assert.match(replied.content[0].text, /Replied to alice/);
  const got = await alice.call("intercom_inbox");
  assert.match(got.content[0].text, /main/);
});

test("request blocks until the peer replies", async () => {
  const pending = alice.call("intercom_request", { to: "bob", message: "ready?", timeout_seconds: 10 });
  const msgs = await bob.call("intercom_wait", { timeout_seconds: 10 });
  const id = msgs.content[0].text.match(/id (m_[0-9a-f]+)/)[1];
  await bob.call("intercom_reply", { message_id: id, message: "yes" });
  const res = await pending;
  assert.match(res.content[0].text, /bob replied:\nyes/);
});
