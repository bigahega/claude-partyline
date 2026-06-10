import fs from "node:fs";
import { findSelf, leave } from "../lib.js";

const input = JSON.parse(fs.readFileSync(0, "utf8"));
const self = findSelf({ sessionId: input.session_id });
if (self) leave(self.name);
