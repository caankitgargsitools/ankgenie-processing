#!/usr/bin/env node
// One run of a private options history test on a GitHub runner: node tools/theta.mjs <run> [grid <job> <jobs>]   (run = theta-gap-<n>)
// Gets a GitHub OIDC token (audience ankgenie-theta-pack), fetches the PRIVATE program (one file) through the desk's study
// door and checks its sha256, fetches the two coins' price files and a public volatility index through the same door, runs
// the program in the runner's temp folder and uploads its results back to the private store. Nothing private is in this
// repository; this log prints short status and count lines only (no link, no price, no result).
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";

const DOOR = "https://umryzxusbdttbcshkajt.supabase.co/functions/v1/study-door";
const run = process.argv[2];
const say = (m) => console.log(`${new Date().toISOString().slice(11, 19)} ${m}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
if (!/^theta-gap-\d{1,3}$/.test(String(run))) { say("bad run name"); process.exit(1); }
// grid mode (13 Dec 2026): job j of n parallel jobs, its result uploaded as grid-<j>.json.gz
const grid = process.argv[3] === "grid", job = Number(process.argv[4]), jobs = Number(process.argv[5]);
if (grid && !(Number.isInteger(job) && Number.isInteger(jobs) && job >= 0 && job < jobs && jobs <= 64)) { say("bad job"); process.exit(1); }

async function token() {
  const u = process.env.ACTIONS_ID_TOKEN_REQUEST_URL, t = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!u || !t) throw new Error("no GitHub token (needs permissions id-token: write)");
  for (let k = 1; k <= 6; k++) {
    const r = await fetch(`${u}&audience=ankgenie-theta-pack`, { headers: { authorization: `bearer ${t}` } }).catch(() => null);
    if (r?.ok) return (await r.json()).value;
    await wait(5000 * k);
  }
  throw new Error("no GitHub token");
}
async function door(body) {
  for (let k = 1; ; k++) {
    const r = await token().then((tk) => fetch(DOOR, { method: "POST", headers: { "content-type": "application/json", "x-gh-oidc": tk }, body: JSON.stringify(body) })).catch(() => null);
    if (r?.ok) return await r.json();
    if (k >= 6) throw new Error(`door ${body.action} failed (${r?.status ?? "network"})`);
    await wait(5000 * k);
  }
}
async function get(url) {
  for (let k = 1; ; k++) {
    const r = await fetch(url).catch(() => null);
    if (r?.ok) return new Uint8Array(await r.arrayBuffer());
    if (k >= 5) throw new Error("download failed");
    await wait(4000 * k);
  }
}
try {
  const { url, sha256 } = await door({ action: "theta_pack" });
  const bytes = await get(url);
  if (crypto.createHash("sha256").update(bytes).digest("hex") !== sha256) throw new Error("program check failed");
  const dir = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || "/tmp", "theta-")), file = path.join(dir, "theta.mjs");
  fs.writeFileSync(file, bytes);
  const files = {}, dvol = {};
  for (const coin of ["BTC", "ETH"]) {
    const asset = `${coin}USD`, { files: list } = await door({ action: "theta_links", asset });
    files[asset] = {};
    for (const f of list ?? []) if (f.kind === "D" || f.kind === "I5" || f.kind.startsWith("I5Y")) files[asset][f.kind] = await get(f.url);
    dvol[coin] = (await door({ action: "theta_dvol", coin })).rows ?? [];
    say(`${coin}: ${Object.keys(files[asset]).length} price files, ${dvol[coin].length} volatility days`);
  }
  say("program ready");
  const m = await import(pathToFileURL(file).href);
  const t0 = Date.now();
  const res = grid ? await m.runGrid({ files, dvol, job, jobs, say, budgetMs: 270 * 60000 }) : await m.run({ files, dvol, say });
  const { url: up } = await door({ action: "theta_put", run, name: grid ? `grid-${job}.json.gz` : "results.json.gz" });
  const body = zlib.gzipSync(Buffer.from(JSON.stringify(res)));
  for (let k = 1; ; k++) {
    const r = await fetch(up, { method: "PUT", headers: { "content-type": "application/gzip", "x-upsert": "true" }, body }).catch(() => null);
    if (r?.ok) break;
    if (k >= 5) throw new Error("upload failed");
    await wait(4000 * k);
  }
  say(`done in ${((Date.now() - t0) / 1000).toFixed(0)} s, results stored privately`);
} catch (e) {
  say(`failed: ${String(e?.message ?? e).split(":")[0].slice(0, 80)}`);
  process.exitCode = 1;
}
