#!/usr/bin/env node
// READ-ONLY check of Luxor sessions from YOUR terminal: is a given session terminated, what did it cost, and is anything of ours still running?
//   node scripts/luxor-session-status.mjs [sessionId ...]
// With no id it lists your workspace's sessions that are not terminated. The key is read from LUXOR_API_KEY or a hidden prompt; it is
// never printed or stored. Nothing here creates, changes or terminates a session.
import * as readline from "node:readline";
import { LuxorSandbox } from "@luxorai/sandbox";

let key = process.env.LUXOR_API_KEY?.trim();
if (!key) {
  if (!process.stdin.isTTY) { console.error("No LUXOR_API_KEY and no terminal for a hidden prompt."); process.exit(2); }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl._writeToOutput = (s) => { if (s.includes("\n") || s.includes("Luxor API key")) process.stdout.write(s); };
  key = await new Promise((res) => rl.question("Luxor API key (input hidden): ", (a) => { rl.close(); res(a.trim()); }));
  process.stdout.write("\n");
}
if (!key) { console.error("Empty key."); process.exit(2); }
const sdk = new LuxorSandbox({ apiKey: key });
const row = (s) => ({ id: s.id, state: s.state, name: s.name, createdAt: s.createdAt?.toISOString?.() ?? null, terminatedAt: s.terminatedAt?.toISOString?.() ?? null, maxDuration: s.maxDurationMs ?? null });
const ids = process.argv.slice(2);
try {
  if (ids.length) {
    for (const id of ids) {
      try {
        const s = await sdk.get(id);
        let cost = null;
        try { cost = await sdk.getSessionCost(id); } catch { /* not available for every state */ }
        console.log(JSON.stringify({ ...row(s), cost }, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2));
      } catch (e) { console.log(JSON.stringify({ id, error: String(e?.name ?? e).slice(0, 80), message: String(e?.message ?? "").slice(0, 160) })); }
    }
  } else {
    const all = await sdk.list();
    const live = all.filter((s) => !/TERMINAT|USER_SHUTDOWN/i.test(String(s.state)));
    console.log(`${all.length} sessions listed, ${live.length} not terminated`);
    for (const s of live) console.log(JSON.stringify(row(s)));
  }
} finally {
  try { await sdk.close?.(); } catch { /* ignore */ }
}
process.exit(0);
