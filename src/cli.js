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

const asName = flag("--as", "terminal");
const line = flag("--line", bus.DEFAULT_LINE);

switch (cmd) {
  case "peers": {
    for (const p of await bus.peers(line)) console.log(`${p.name}\t${p.cwd}`);
    break;
  }
  case "send": {
    const [to, ...words] = rest;
    const ack = await bus.sendTo(line, to, bus.outgoing({ from: asName, to, text: words.join(" ") }));
    console.log(`delivered ${ack.id} to ${to} on line ${line}`);
    break;
  }
  default:
    console.log("usage: claude-partyline <peers | send <to> <text...>> [--as name] [--line line]");
}
