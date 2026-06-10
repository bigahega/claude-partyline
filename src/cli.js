#!/usr/bin/env node
import * as bus from "./lib.js";

const argv = process.argv.slice(2);
const [cmd, ...rest] = argv;

function flag(name, def) {
  const i = rest.indexOf(name);
  if (i === -1) return def;
  const [, value] = rest.splice(i, 2);
  return value;
}

const asName = flag("--as");
const timeout = Number(flag("--timeout", "60"));

function me() {
  if (asName) return asName;
  const self = bus.findSelf();
  if (self) return self.name;
  console.error("not identifiable from here — pass --as <name> (or run `claude-intercom join <name>` first)");
  process.exit(1);
}

switch (cmd) {
  case "join": {
    const entry = bus.join({ name: rest[0] });
    console.log(`joined as ${entry.name}`);
    break;
  }
  case "leave": {
    bus.leave(rest[0] || me());
    console.log("left");
    break;
  }
  case "peers": {
    for (const s of bus.listSessions()) {
      console.log(`${s.name}\t${bus.isAlive(s) ? "online" : "offline"}\t${s.cwd}`);
    }
    break;
  }
  case "send": {
    const [to, ...words] = rest;
    const msg = bus.send({ from: me(), to, text: words.join(" ") });
    console.log(`sent ${msg.id}`);
    break;
  }
  case "inbox": {
    const msgs = bus.readNew(me());
    console.log(msgs.length ? bus.formatMessages(msgs) : "(empty)");
    break;
  }
  case "wait": {
    const msgs = await bus.waitFor(me(), { timeoutMs: timeout * 1000 });
    if (!msgs.length) process.exit(3);
    console.log(bus.formatMessages(msgs));
    break;
  }
  default:
    console.log(
      "usage: claude-intercom <join [name] | leave [name] | peers | send <to> <text...> | inbox | wait> [--as name] [--timeout seconds]"
    );
}
