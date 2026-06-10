import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, test } from "node:test";
import * as bus from "../src/lib.js";

const HOOKS = path.join(import.meta.dirname, "..", "src", "hooks");

let dir;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "intercom-hooks-"));
  process.env.INTERCOM_DIR = dir;
  process.env.INTERCOM_NO_PIDWALK = "1";
});

function runHook(script, input) {
  return execFileSync("node", [path.join(HOOKS, script)], {
    input: JSON.stringify(input),
    encoding: "utf8",
    env: { ...process.env, INTERCOM_DIR: dir, INTERCOM_NO_PIDWALK: "1" },
  });
}

test("hooks are silent for sessions that have not joined", () => {
  assert.equal(runHook("user-prompt-submit.js", { session_id: "nobody" }), "");
  assert.equal(runHook("stop.js", { session_id: "nobody" }), "");
});

test("user-prompt-submit injects pending messages as context", () => {
  bus.join({ name: "alice", sessionId: "sa" });
  bus.join({ name: "bob", sessionId: "sb" });
  bus.send({ from: "alice", to: "bob", text: "psst" });
  const out = JSON.parse(runHook("user-prompt-submit.js", { session_id: "sb" }));
  assert.equal(out.hookSpecificOutput.hookEventName, "UserPromptSubmit");
  assert.match(out.hookSpecificOutput.additionalContext, /psst/);
  assert.equal(runHook("user-prompt-submit.js", { session_id: "sb" }), "");
});

test("stop hook blocks with the message and then lets go", () => {
  bus.join({ name: "alice", sessionId: "sa" });
  bus.join({ name: "bob", sessionId: "sb" });
  bus.send({ from: "alice", to: "bob", text: "before you go" });
  const out = JSON.parse(runHook("stop.js", { session_id: "sb", stop_hook_active: false }));
  assert.equal(out.decision, "block");
  assert.match(out.reason, /before you go/);
  assert.equal(runHook("stop.js", { session_id: "sb", stop_hook_active: true }), "");
});

test("session-end unregisters", () => {
  bus.join({ name: "bob", sessionId: "sb" });
  runHook("session-end.js", { session_id: "sb", reason: "other" });
  assert.ok(!bus.listSessions().some((s) => s.name === "bob"));
});

test("hook delivery caps the number of injected messages", () => {
  bus.join({ name: "alice", sessionId: "sa" });
  bus.join({ name: "bob", sessionId: "sb" });
  for (let i = 0; i < 25; i++) bus.send({ from: "alice", to: "bob", text: `msg ${i}` });
  const out = JSON.parse(runHook("user-prompt-submit.js", { session_id: "sb" }));
  const ctx = out.hookSpecificOutput.additionalContext;
  assert.match(ctx, /5 earlier message\(s\) omitted/);
  assert.match(ctx, /msg 24/);
  assert.doesNotMatch(ctx, /msg 4\n/);
});
