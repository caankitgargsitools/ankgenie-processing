#!/usr/bin/env node
// One study job on a GitHub runner: node tools/job.mjs <run> <group> <asset>
// Gets a GitHub OIDC token (audience ankgenie-study), fetches the private program pack and this asset's price files through
// the desk's study door into the runner's temp folder, runs the study, and uploads the results back to the private store.
// Prints nothing but short status lines: no link, no price, no result goes into this public log.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const [run, group, asset] = process.argv.slice(2);
const DOOR = "https://umryzxusbdttbcshkajt.supabase.co/functions/v1/study-door";
const TMP = process.env.RUNNER_TEMP || "/tmp", W = path.join(TMP, "study"), say = (m) => console.log(`[${asset}] ${m}`);
const job = `${group}-${asset}`.toLowerCase().replace(/[^a-z0-9_.-]/g, "_");

async function token() {
  const u = process.env.ACTIONS_ID_TOKEN_REQUEST_URL, t = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  for (let k = 0; k < 6; k++) {
    const r = await fetch(`${u}&audience=ankgenie-study`, { headers: { authorization: `bearer ${t}` } }).catch(() => null);
    if (r?.ok) return (await r.json()).value;
    await new Promise((s) => setTimeout(s, 5000 * (k + 1)));
  }
  throw new Error("no GitHub token");
}
async function door(body, tries = 6) {
  for (let k = 0; ; k++) {
    const r = await token().then((tk) => fetch(DOOR, { method: "POST", headers: { "content-type": "application/json", "x-gh-oidc": tk }, body: JSON.stringify(body) })).catch(() => null);
    if (r?.ok) return await r.json();
    if (k >= tries) throw new Error(`door ${body.action} failed (${r?.status ?? "network"})`);
    await new Promise((s) => setTimeout(s, 5000 * (k + 1)));
  }
}
async function get(url, file) {
  for (let k = 0; k < 5; k++) {
    const r = await fetch(url).catch(() => null);
    if (r?.ok) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.from(await r.arrayBuffer())); return; }
    await new Promise((s) => setTimeout(s, 4000 * (k + 1)));
  }
  throw new Error("download failed");
}
async function put(file, name) {
  const { url } = await door({ action: "put", run, name });
  for (let k = 0; k < 5; k++) {
    const r = await fetch(url, { method: "PUT", headers: { "content-type": "application/gzip", "x-upsert": "true" }, body: fs.readFileSync(file) }).catch(() => null);
    if (r?.ok) return;
    await new Promise((s) => setTimeout(s, 4000 * (k + 1)));
  }
  throw new Error("upload failed");
}
const note = (state, msg = "") => door({ action: "note", run, job, state, msg }).catch(() => {});

try {
  await note("started");
  const { url } = await door({ action: "pack" });
  await get(url, path.join(W, "pack.tgz"));
  execFileSync("tar", ["-xzf", path.join(W, "pack.tgz"), "-C", W]);
  const data = path.join(W, "data"), out = path.join(W, "out"), logf = path.join(W, "run.log");
  const env = { ...process.env, STUDY_DATA: data, STUDY_COSTS: path.join(W, "pack/desk_costs.mjs"), STUDY_CACHE: path.join(W, "cache") };
  fs.writeFileSync(logf, "");
  // what to fetch: the pack's own plan (tools/study/inputs.mjs), else the asset's lab files (the first MCX runs)
  const plan = fs.existsSync(path.join(W, "pack/tools/study/inputs.mjs"))
    ? JSON.parse(execFileSync(process.execPath, [path.join(W, "pack/tools/study/inputs.mjs"), group, asset], { env }).toString())
    : { reqs: [{ links: { asset }, dir: `${group === "MCX" ? "lab_mcx" : group.toLowerCase()}/${asset}`, need: true }], prep: null };
  let n = 0;
  for (const q of plan.reqs) {
    const { files } = await door({ action: "links", ...q.links });
    if (!files?.length && q.need) throw new Error("no price files");
    for (const f of files ?? []) if (!q.only || q.only.includes(f.kind)) { await get(f.url, path.join(data, q.dir, `${f.kind}.json.gz`)); n++; }
  }
  if (plan.prep) {
    // public market data the pack fetches itself (crypto: Binance's 1-minute klines); its lines go to the private log only
    try { execFileSync(process.execPath, plan.prep.map((x, i) => (i === 0 ? x : x.includes("/") ? path.join(data, x) : x)), { env, cwd: data, stdio: ["ignore", fs.openSync(logf, "a"), fs.openSync(logf, "a")], maxBuffer: 1 << 30 }); }
    catch { throw new Error("public price download failed"); }
  }
  say(`inputs ready (${n} files${plan.prep ? " + public prices" : ""})`);
  const t0 = Date.now();
  try {
    execFileSync(process.execPath, [path.join(W, "pack/tools/study/run.mjs"), "--group", group, "--stage", "all", "--lib", "lib", "--assets", asset, "--workers", "4", "--shards", "4", "--out", out],
      { env, stdio: ["ignore", fs.openSync(logf, "a"), fs.openSync(logf, "a")], maxBuffer: 1 << 30 });
  } catch { say("study run ended with an error (log uploaded privately)"); }
  const mins = ((Date.now() - t0) / 60000).toFixed(1);
  execFileSync("tar", ["-czf", path.join(W, "res.tgz"), "-C", W, "out", "run.log"]);
  await put(path.join(W, "res.tgz"), `${job}.tgz`);
  await note("done", `${mins} min`);
  say(`done in ${mins} min, results stored privately`);
} catch (e) {
  await note("failed", String(e.message).slice(0, 200));
  say(`failed: ${String(e.message).slice(0, 120)}`);
  process.exit(1);
}
