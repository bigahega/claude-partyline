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

switch (cmd) {
  case "peers": {
    for (const p of await bus.peers()) console.log(`${p.name}\t${p.cwd}`);
    break;
  }
  case "send": {
    const [to, ...words] = rest;
    const ack = await bus.sendTo(to, bus.outgoing({ from: asName, to, text: words.join(" ") }));
    console.log(`delivered ${ack.id} to ${to}`);
    break;
  }
  default:
    console.log("usage: claude-partyline <peers | send <to> <text...>> [--as name]");
}
