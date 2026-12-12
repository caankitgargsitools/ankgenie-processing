#!/usr/bin/env node
// One news-import job on a GitHub runner: node tools/news.mjs <args for the importer>
// Gets a GitHub OIDC token (audience ankgenie-news-pack), fetches the PRIVATE news program (one file) through the desk's study
// door, checks its sha256, and runs it from the runner's temp folder. The program reads public news data (GDELT) and sends it
// to the desk with its own GitHub token. Nothing private is in this repository; this log prints short count lines only.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";

const DOOR = "https://umryzxusbdttbcshkajt.supabase.co/functions/v1/study-door";
const say = (m) => console.log(`${new Date().toISOString().slice(11, 19)} ${m}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function token() {
  const u = process.env.ACTIONS_ID_TOKEN_REQUEST_URL, t = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!u || !t) throw new Error("no GitHub token (needs permissions id-token: write)");
  for (let k = 1; k <= 6; k++) {
    const r = await fetch(`${u}&audience=ankgenie-news-pack`, { headers: { authorization: `bearer ${t}` } }).catch(() => null);
    if (r?.ok) return (await r.json()).value;
    await wait(5000 * k);
  }
  throw new Error("no GitHub token");
}
async function pack() {
  for (let k = 1; ; k++) {
    try {
      const r = await fetch(DOOR, { method: "POST", headers: { "content-type": "application/json", "x-gh-oidc": await token() }, body: JSON.stringify({ action: "news_pack" }) });
      if (!r.ok) throw new Error(`door ${r.status}`);
      const { url, sha256 } = await r.json();
      const g = await fetch(url);
      if (!g.ok) throw new Error(`download ${g.status}`);
      const bytes = Buffer.from(await g.arrayBuffer());
      if (crypto.createHash("sha256").update(bytes).digest("hex") !== sha256) throw new Error("program check failed");
      return bytes;
    } catch (e) {
      if (k >= 6) throw e;
      await wait(5000 * k);
    }
  }
}
try {
  const dir = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || "/tmp", "news-"));
  const file = path.join(dir, "news.mjs");
  fs.writeFileSync(file, await pack());
  say("program ready");
  const m = await import(pathToFileURL(file).href);
  process.exitCode = await m.main(process.argv.slice(2));
} catch (e) {
  say(`failed: ${String(e?.message ?? e).split(":")[0].slice(0, 80)}`);
  process.exitCode = 1;
}
