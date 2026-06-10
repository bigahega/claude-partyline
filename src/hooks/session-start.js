import fs from "node:fs";
import path from "node:path";
import { root } from "../lib.js";

const bus = path.join(root(), "bus.jsonl");
fs.mkdirSync(path.dirname(bus), { recursive: true });
if (!fs.existsSync(bus)) fs.writeFileSync(bus, "");
console.log(
  JSON.stringify({
    hookSpecificOutput: { hookEventName: "SessionStart", watchPaths: [bus] },
  })
);
