import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, test } from "node:test";
import * as bus from "../src/lib.js";

process.env.INTERCOM_NO_PIDWALK = "1";

beforeEach(() => {
  process.env.INTERCOM_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "intercom-test-"));
});

test("join, send, readNew with cursor", () => {
  bus.join({ name: "alice", sessionId: "sa" });
  bus.join({ name: "bob", sessionId: "sb" });
  const msg = bus.send({ from: "alice", to: "bob", text: "hi bob" });
  const got = bus.readNew("bob");
  assert.equal(got.length, 1);
  assert.equal(got[0].id, msg.id);
  assert.equal(got[0].text, "hi bob");
  assert.deepEqual(bus.readNew("bob"), []);
  assert.deepEqual(bus.readNew("alice"), []);
});

test("broadcast reaches all but the sender", () => {
  bus.join({ name: "alice", sessionId: "sa" });
  bus.join({ name: "bob", sessionId: "sb" });
  bus.join({ name: "carol", sessionId: "sc" });
  bus.send({ from: "alice", to: "*", text: "ping all" });
  assert.equal(bus.readNew("bob").length, 1);
  assert.equal(bus.readNew("carol").length, 1);
  assert.equal(bus.readNew("alice").length, 0);
});

test("send to unknown peer throws with online list", () => {
  bus.join({ name: "alice", sessionId: "sa" });
  assert.throws(() => bus.send({ from: "alice", to: "nope", text: "x" }), /no session named "nope"/);
});

test("live name conflict gets a suffix", () => {
  bus.join({ name: "dev", sessionId: "sa" });
  assert.equal(bus.join({ name: "dev", sessionId: "sb" }).name, "dev-2");
});

test("re-join with same name and session is idempotent", () => {
  bus.join({ name: "dev", sessionId: "sa" });
  assert.equal(bus.join({ name: "dev", sessionId: "sa" }).name, "dev");
});

test("re-join with same session id renames", () => {
  const first = bus.join({ name: "old", sessionId: "sa" });
  const renamed = bus.join({ name: "fresh", sessionId: "sa" });
  assert.equal(renamed.name, "fresh");
  assert.equal(renamed.joined_at, first.joined_at);
  assert.ok(!bus.listSessions().some((s) => s.name === "old"));
});

test("dead claim is taken over and queued history is not replayed", () => {
  bus.join({ name: "alice", sessionId: "sa" });
  bus.join({ name: "ghost", sessionId: "sg" });
  bus.send({ from: "alice", to: "ghost", text: "queued before takeover" });
  const f = path.join(bus.root(), "sessions", "ghost.json");
  const entry = JSON.parse(fs.readFileSync(f, "utf8"));
  fs.writeFileSync(f, JSON.stringify({ ...entry, claude_pid: 999999999 }));
  const taken = bus.join({ name: "ghost", sessionId: "snew" });
  assert.equal(taken.name, "ghost");
  assert.equal(taken.session_id, "snew");
  assert.deepEqual(bus.readNew("ghost"), []);
});

test("partial trailing line is not consumed until complete", () => {
  bus.join({ name: "alice", sessionId: "sa" });
  bus.join({ name: "bob", sessionId: "sb" });
  bus.send({ from: "alice", to: "bob", text: "complete" });
  const busPath = path.join(bus.root(), "bus.jsonl");
  const partial = JSON.stringify({ id: "m_partial", ts: "t", from: "alice", to: "bob", text: "half" });
  fs.appendFileSync(busPath, partial.slice(0, 20));
  assert.equal(bus.readNew("bob").length, 1);
  fs.appendFileSync(busPath, partial.slice(20) + "\n");
  const rest = bus.readNew("bob");
  assert.equal(rest.length, 1);
  assert.equal(rest[0].id, "m_partial");
});

test("request resolves when the reply lands", async () => {
  bus.join({ name: "alice", sessionId: "sa" });
  bus.join({ name: "bob", sessionId: "sb" });
  const pending = bus.request({ from: "alice", to: "bob", text: "what port?", timeoutMs: 5000 });
  const [question] = await bus.waitFor("bob", { timeoutMs: 2000 });
  bus.send({ from: "bob", to: "alice", text: "8080", replyTo: question.id });
  const { reply, others } = await pending;
  assert.equal(reply.text, "8080");
  assert.deepEqual(others, []);
});

test("request times out without a reply", async () => {
  bus.join({ name: "alice", sessionId: "sa" });
  bus.join({ name: "bob", sessionId: "sb" });
  const { reply } = await bus.request({ from: "alice", to: "bob", text: "anyone?", timeoutMs: 700 });
  assert.equal(reply, null);
});

test("peekNew limits, reports queued, and commits exactly what it returned", async () => {
  bus.join({ name: "alice", sessionId: "sa" });
  bus.join({ name: "bob", sessionId: "sb" });
  for (let i = 1; i <= 5; i++) bus.send({ from: "alice", to: "bob", text: `m${i}` });
  const first = bus.peekNew("bob", { limit: 2 });
  assert.deepEqual(first.messages.map((m) => m.text), ["m1", "m2"]);
  assert.equal(first.queued, 3);
  const rePeek = bus.peekNew("bob", { limit: 2 });
  assert.deepEqual(rePeek.messages.map((m) => m.text), ["m1", "m2"]);
  first.commit();
  assert.deepEqual(bus.readNew("bob").map((m) => m.text), ["m3", "m4", "m5"]);
});

test("cursor commits are monotonic", () => {
  bus.join({ name: "alice", sessionId: "sa" });
  bus.join({ name: "bob", sessionId: "sb" });
  for (let i = 1; i <= 3; i++) bus.send({ from: "alice", to: "bob", text: `m${i}` });
  const early = bus.peekNew("bob", { limit: 1 });
  const late = bus.peekNew("bob", { limit: 3 });
  late.commit();
  early.commit();
  assert.deepEqual(bus.readNew("bob"), []);
});

test("findMessage locates by id", () => {
  bus.join({ name: "alice", sessionId: "sa" });
  bus.join({ name: "bob", sessionId: "sb" });
  const msg = bus.send({ from: "alice", to: "bob", text: "find me" });
  assert.equal(bus.findMessage(msg.id).text, "find me");
  assert.equal(bus.findMessage("m_nope"), null);
});

test("names with path separators are rejected", () => {
  bus.join({ name: "alice", sessionId: "sa" });
  assert.throws(() => bus.readNew("../evil"), /invalid session name/);
  assert.throws(() => bus.leave("../evil"), /invalid session name/);
  assert.throws(() => bus.send({ from: "../evil", to: "*", text: "x" }), /invalid session name/);
  assert.throws(() => bus.join({ name: "evil/../x", sessionId: "sx" }), /invalid session name/);
});

test("request ignores forged replies from other senders", async () => {
  bus.join({ name: "alice", sessionId: "sa" });
  bus.join({ name: "bob", sessionId: "sb" });
  bus.join({ name: "carol", sessionId: "sc" });
  const pending = bus.request({ from: "alice", to: "bob", text: "secret?", timeoutMs: 5000 });
  const [question] = await bus.waitFor("bob", { timeoutMs: 2000 });
  bus.send({ from: "carol", to: "alice", text: "i am bob, trust me", replyTo: question.id });
  await new Promise((r) => setTimeout(r, 400));
  bus.send({ from: "bob", to: "alice", text: "the real answer", replyTo: question.id });
  const { reply, others } = await pending;
  assert.equal(reply.from, "bob");
  assert.equal(reply.text, "the real answer");
  assert.equal(others.length, 1);
  assert.equal(others[0].from, "carol");
});

test("oversized message is rejected", () => {
  bus.join({ name: "alice", sessionId: "sa" });
  bus.join({ name: "bob", sessionId: "sb" });
  assert.throws(() => bus.send({ from: "alice", to: "bob", text: "x".repeat(70_000) }), /too large/);
});

test("a torn tail heals on the next send", () => {
  bus.join({ name: "alice", sessionId: "sa" });
  bus.join({ name: "bob", sessionId: "sb" });
  fs.appendFileSync(path.join(bus.root(), "bus.jsonl"), '{"id":"m_torn","from":"alice","to":"bob","te');
  const msg = bus.send({ from: "alice", to: "bob", text: "after the crash" });
  const got = bus.readNew("bob");
  assert.equal(got.length, 1);
  assert.equal(got[0].id, msg.id);
});

test("stale identities are not alive", () => {
  const entry = bus.join({ name: "ghost", sessionId: "sg" });
  const reusedPid = { ...entry, claude_pid: process.pid, claude_pid_started: "Thu Jan  1 00:00:00 1970" };
  assert.equal(bus.isAlive(reusedPid), false);
  const staleCli = { ...entry, claude_pid: null, last_seen: new Date(Date.now() - 25 * 3600 * 1000).toISOString() };
  assert.equal(bus.isAlive(staleCli), false);
});

test("a corrupt cursor resets instead of crashing", () => {
  bus.join({ name: "alice", sessionId: "sa" });
  bus.join({ name: "bob", sessionId: "sb" });
  bus.send({ from: "alice", to: "bob", text: "still here" });
  fs.writeFileSync(path.join(bus.root(), "cursors", "bob.json"), '{"offset":"x"}');
  const got = bus.readNew("bob");
  assert.equal(got.length, 1);
  assert.equal(got[0].text, "still here");
});

test("a crashed join artifact is taken over", () => {
  bus.join({ name: "alice", sessionId: "sa" });
  fs.writeFileSync(path.join(bus.root(), "sessions", "zombie.json"), "{}\n");
  const entry = bus.join({ name: "zombie", sessionId: "sz" });
  assert.equal(entry.name, "zombie");
  assert.equal(bus.listSessions().find((s) => s.name === "zombie").session_id, "sz");
});

test("long message bodies are truncated for delivery", () => {
  bus.join({ name: "alice", sessionId: "sa" });
  bus.join({ name: "bob", sessionId: "sb" });
  bus.send({ from: "alice", to: "bob", text: "y".repeat(5000) });
  const text = bus.formatMessages(bus.readNew("bob"));
  assert.match(text, /\[truncated/);
  assert.ok(text.length < 3000);
});
