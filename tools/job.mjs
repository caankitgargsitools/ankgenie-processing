#!/usr/bin/env node
// One study job on a GitHub runner: node tools/job.mjs <run> <group> <asset> [slice i/n | join n | combo]
//   slice i/n: stage 1 only, over slice i of n of the strategy library; uploads <job>.s1.<i>of<n>.tgz (12 Dec 2026: crypto's
//              1-minute years ran past GitHub's 6-hour job limit in one job, run crypto-1)
//   join n:    reads back the asset's n stage-1 slices of this run, joins them, then runs stages 2, 3, desk and combo
//   combo:     reads back the asset's joined result <job>.tgz of this run and runs the combination stage again on it, then
//              stores the updated <job>.tgz (13 Dec 2026: a combo stage that ended with an error is re-run on its own)
//   desk:      only the desk stage, in a fresh folder, from the asset's Lab files only (no public download); stores <job>.tgz
//              under this run (13 Dec 2026: the desk stage re-run alone, so a run name of its own, e.g. "desk-2")
//   (none):    every stage in this job, as before
// STUDY_OPTS (13 Dec 2026, from run.json's "opts"): {"types": "15,60,D", "agg": 15, "lib": "tv17", "s1cap": 60, "from": "2024-01"}
// ("skip": "desk" or "desk,combo" leaves those stages out of a full / join job, e.g. a strategy-subset run) — candle types of stage 1, the base merged into N-minute bars, a named strategy subset, the per-strategy cap in minutes, and the
// first month of a public download. Each value is checked here; anything else is refused.
// The later stages run one by one and the results are uploaded after each (a job cut off keeps what it finished).
// Gets a GitHub OIDC token (audience ankgenie-study), fetches the private program pack and this asset's price files through
// the desk's study door into the runner's temp folder, runs the study, and uploads the results back to the private store.
// Prints nothing but short status lines: no link, no price, no result goes into this public log.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const [run, group, asset, mode, modeArg] = process.argv.slice(2);
const slice = mode === "slice" && /^\d{1,2}\/\d{1,2}$/.test(String(modeArg)) ? modeArg : null;
const join = mode === "join" && /^\d{1,2}$/.test(String(modeArg)) ? Number(modeArg) : 0;
const combo = mode === "combo", deskOnly = mode === "desk";
if (mode && !slice && !join && !combo && !deskOnly) { console.log("bad mode"); process.exit(1); }
/** run.json's opts → run.mjs arguments and the download's first month (null = refused). */
export function optsArgs(text) {
  let o = {};
  try { o = text ? JSON.parse(text) : {}; } catch { return null; }
  if (!o || typeof o !== "object" || Array.isArray(o)) return null;
  const args = [], ok = { types: /^[0-9DHAR,]{1,60}$/, agg: /^(1|5|15|30|60)$/, lib: /^[A-Za-z0-9_]{1,40}$/, skip: /^(desk|combo)(,(desk|combo))?$/, s1cap: /^\d{1,3}$/, from: /^20\d{2}-(0[1-9]|1[0-2])$/ };
  for (const [k, v] of Object.entries(o)) { if (!ok[k] || !ok[k].test(String(v))) return null; if (k !== "from" && k !== "lib" && k !== "skip") args.push(`--${k}`, String(v)); }
  return { args, lib: o.lib ? String(o.lib) : "lib", from: o.from ? String(o.from) : null, skip: o.skip ? String(o.skip).split(",") : [] };
}
const OPTS = optsArgs(process.env.STUDY_OPTS ?? "");
if (!OPTS) { console.log("bad opts"); process.exit(1); }
const DOOR = "https://umryzxusbdttbcshkajt.supabase.co/functions/v1/study-door";
const TMP = process.env.RUNNER_TEMP || "/tmp", W = path.join(TMP, "study"), say = (m) => console.log(`[${asset}] ${m}`);
const job = `${group}-${asset}`.toLowerCase().replace(/[^a-z0-9_-]/g, "_");
const sliceName = (i, n) => `${job}.s1.${i}of${n}.tgz`;
const noteJob = slice ? `${job}.s1.${slice.replace("/", "of")}` : combo ? `${job}.combo` : deskOnly ? `${job}.desk` : job;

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
const note = (state, msg = "") => door({ action: "note", run, job: noteJob, state, msg }).catch(() => {});
/** Is this result file already in the private store? The door answers 404 for a name it doesn't hold (13 Dec 2026: a run
 *  pushed again re-runs only the slices it lacks). Unsure after a few tries → false (the slice runs again). */
async function stored(name) {
  for (let k = 0; k < 4; k++) {
    const r = await token().then((tk) => fetch(DOOR, { method: "POST", headers: { "content-type": "application/json", "x-gh-oidc": tk }, body: JSON.stringify({ action: "get", run, name }) })).catch(() => null);
    if (r?.ok) return !!(await r.json().catch(() => ({})))?.url;
    if (r?.status === 404) return false;
    await new Promise((s) => setTimeout(s, 5000 * (k + 1)));
  }
  return false;
}

try {
  if (slice) {
    const [i, n] = slice.split("/");
    if (await stored(sliceName(i, n))) { say("slice already stored"); process.exit(0); }
  }
  await note("started");
  const { url } = await door({ action: "pack" });
  await get(url, path.join(W, "pack.tgz"));
  execFileSync("tar", ["-xzf", path.join(W, "pack.tgz"), "-C", W]);
  const data = path.join(W, "data"), out = path.join(W, "out"), logf = path.join(W, "run.log");
  const env = { ...process.env, STUDY_DATA: data, STUDY_COSTS: path.join(W, "pack/desk_costs.mjs"), STUDY_CACHE: path.join(W, "cache"), ...(OPTS.from ? { STUDY_FROM: OPTS.from } : {}) };
  if (combo) {
    // the asset's stored result of this run (its out/ folder and log) under this job's folder; the combo stage's old output
    // (if any) taken away so the stage runs again
    const r = await door({ action: "get", run, name: `${job}.tgz` }).catch(() => null);
    if (!r?.url) throw new Error("no stored result for this asset");
    await get(r.url, path.join(W, "prev.tgz"));
    execFileSync("tar", ["-xzf", path.join(W, "prev.tgz"), "-C", W]);
    fs.rmSync(path.join(out, group, "combo"), { recursive: true, force: true });
    if (!fs.existsSync(logf)) fs.writeFileSync(logf, "");
    say("stored result read back");
  } else fs.writeFileSync(logf, "");
  // what to fetch: the pack's own plan (tools/study/inputs.mjs), else the asset's lab files (the first MCX runs)
  const plan = fs.existsSync(path.join(W, "pack/tools/study/inputs.mjs"))
    ? JSON.parse(execFileSync(process.execPath, [path.join(W, "pack/tools/study/inputs.mjs"), group, asset, ...(deskOnly ? ["desk"] : [])], { env }).toString())
    : { reqs: [{ links: { asset }, dir: `${group === "MCX" ? "lab_mcx" : group.toLowerCase()}/${asset}`, need: true }], prep: null };
  let n = 0;
  for (const q of plan.reqs) {
    const { files } = await door({ action: "links", ...q.links });
    if (!files?.length && q.need) throw new Error("no price files");
    for (const f of files ?? []) if (!q.only || q.only.includes(f.kind)) { await get(f.url, path.join(data, q.dir, `${f.kind}.json.gz`)); n++; }
  }
  if (plan.prep) {
    fs.mkdirSync(data, { recursive: true }); // a group with no Lab files (BN, FXM, FNO) has no data folder yet (13 Dec 2026)
    // public market data the pack fetches itself (crypto: Binance's 1-minute klines); its lines go to the private log only
    try { execFileSync(process.execPath, plan.prep.map((x, i) => (i === 0 ? x : x.includes("/") ? path.join(data, x) : x)), { env, cwd: data, stdio: ["ignore", fs.openSync(logf, "a"), fs.openSync(logf, "a")], maxBuffer: 1 << 30 }); }
    catch { throw new Error("public price download failed"); }
  }
  say(`inputs ready (${n} files${plan.prep ? " + public prices" : ""})`);
  const t0 = Date.now();
  const study = (stage, extra = []) => execFileSync(process.execPath, [path.join(W, "pack/tools/study/run.mjs"), "--group", group, "--stage", stage, "--lib", OPTS.lib, "--assets", asset, "--workers", "4", "--shards", "4", "--out", out, ...OPTS.args, ...extra],
    { env, stdio: ["ignore", fs.openSync(logf, "a"), fs.openSync(logf, "a")], maxBuffer: 1 << 30 });
  const upload = async (name) => { execFileSync("tar", ["-czf", path.join(W, "res.tgz"), "-C", W, "out", "run.log"]); await put(path.join(W, "res.tgz"), name); };
  let bad = 0;
  if (slice) {
    try { study("1", ["--slice", slice]); } catch { bad++; say("stage 1 slice ended with an error (log uploaded privately)"); }
    const [i, n] = slice.split("/");
    await upload(sliceName(i, n));
  } else {
    if (join) {
      // the other jobs' slices of this asset, unpacked over this job's folder (each holds only its own s1 files)
      for (let i = 0; i < join; i++) {
        const { url } = await door({ action: "get", run, name: sliceName(i, join) });
        const f = path.join(W, `slice${i}.tgz`), d = path.join(W, `slice${i}`);
        await get(url, f); fs.mkdirSync(d, { recursive: true }); execFileSync("tar", ["-xzf", f, "-C", d]);
        fs.cpSync(path.join(d, "out"), out, { recursive: true });
      }
      say(`${join} stage-1 slices read back`);
    }
    for (const stage of combo ? ["combo"] : deskOnly ? ["desk"] : (join ? ["2", "3", "desk", "combo"] : ["1", "2", "3", "desk", "combo"]).filter((x) => !OPTS.skip.includes(x))) {
      try { study(stage, join && stage === "2" ? ["--join", String(join)] : []); } catch { bad++; say(`stage ${stage} ended with an error (log uploaded privately)`); }
      await upload(`${job}.tgz`);
      say(`stage ${stage} done (${((Date.now() - t0) / 60000).toFixed(1)} min), stored privately`);
    }
  }
  const mins = ((Date.now() - t0) / 60000).toFixed(1);
  await note(bad ? "errors" : "done", `${mins} min`);
  say(`done in ${mins} min, results stored privately`);
} catch (e) {
  await note("failed", String(e.message).slice(0, 200));
  say(`failed: ${String(e.message).slice(0, 120)}`);
  process.exit(1);
}
