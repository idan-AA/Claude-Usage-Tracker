process.env.TZ = "America/New_York";
/* Captures the Insights figures for the hand-made sample (sample.json) and writes them to expected.json.
   Two modes:
     node tests/insights/capture.js --page <index.html>   runs the figures as they are written inside the page file
     node tests/insights/capture.js                       runs the figures from netlify-deploy/insights-measures.js
   Add --out <file> to write somewhere other than tests/insights/expected.json.
   expected.json was first captured from the page before the figures moved into their own file.
   Re-capturing is legitimate only in a ticket that intentionally changes a figure, never to make a failing move or refactor pass. */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

function loadSample() {
  return JSON.parse(fs.readFileSync(path.join(__dirname, "sample.json"), "utf8"));
}

/* a fresh copy of the history response, with the scenario's report fields laid over the report */
function scenarioInput(sample, scenario) {
  const input = JSON.parse(JSON.stringify(sample.histories[scenario.history]));
  if (scenario.report) Object.assign(input.report, scenario.report);
  /* Working hours: the report says which hours count (wh) and gives blocked minutes inside them (blkw).
     The sample has no blkw, so a scenario with "wh" sets it to a fixed share of each row's blocked minutes. */
  if (scenario.wh) {
    input.report.wh = scenario.wh.hours;
    const part = (x) => { x.blkw = Math.round(x.blk * scenario.wh.share); };
    input.report.totals.forEach(part);
    input.report.daily.forEach(part);
    if (input.previous) input.previous.totals.forEach(part);
  }
  return input;
}

/* runs the Insights code found inside a page file, in a bare vm context that only has page state */
function runPage(pagePath, sample) {
  const lines = fs.readFileSync(pagePath, "utf8").split(/\r?\n/);
  const start = lines.findIndex((l) => l.startsWith("const INS = {"));
  if (start < 0) throw new Error("marker not found in " + pagePath + ": a line starting 'const INS = {'");
  const fn = lines.findIndex((l) => l === "function computeIns(d) {");
  if (fn < 0) throw new Error("marker not found in " + pagePath + ": the line 'function computeIns(d) {'");
  let end = fn + 1;
  while (end < lines.length && lines[end] !== "}") end++;
  if (end >= lines.length) throw new Error("marker not found in " + pagePath + ": the closing '}' of computeIns");
  const code = lines.slice(start, end + 1).join("\n") + "\n;globalThis.__h = { INS, computeIns };";
  const ctx = vm.createContext({ state: { prefs: {} } });
  vm.runInContext(code, ctx, { filename: "page-insights.js" });
  const out = {};
  for (const scenario of sample.scenarios) {
    ctx.__h.INS.filter = scenario.filter;
    ctx.state.prefs = { ins_under: scenario.th.under, ins_more_h: scenario.th.moreH };
    out[scenario.name] = ctx.__h.computeIns(scenarioInput(sample, scenario));
  }
  return out;
}

/* runs the figures from the module file */
function runModule(sample) {
  const file = path.join(__dirname, "..", "..", "netlify-deploy", "insights-measures.js");
  if (!fs.existsSync(file)) throw new Error("insights-measures.js not found: use --page <index.html>");
  const { computeIns } = require(file);
  const out = {};
  for (const scenario of sample.scenarios) {
    const input = scenarioInput(sample, scenario);
    out[scenario.name] = computeIns(input, scenario.filter, scenario.th, input.now);
  }
  return out;
}

/* plain JSON form of a result: undefined and non-finite numbers and Maps are written out so nothing is lost */
function toPlain(v) {
  if (v === undefined) return { __undef: true };
  if (typeof v === "number") return Number.isFinite(v) ? v : String(v);
  if (v === null || typeof v !== "object") return v;
  /* page results come from another realm, so instanceof would not work here */
  if (Object.prototype.toString.call(v) === "[object Map]") {
    return { __map: Array.from(v.entries()).map(([k, x]) => [toPlain(k), toPlain(x)]) };
  }
  if (Array.isArray(v)) return v.map(toPlain);
  const o = {};
  for (const k of Object.keys(v)) o[k] = toPlain(v[k]);
  return o;
}

function build(results) {
  const names = Object.keys(results);
  const scenarios = {};
  for (const n of names) scenarios[n] = toPlain(results[n]);
  return { fields: names.length ? Object.keys(results[names[0]]) : [], scenarios };
}

function summary(name, r) {
  const n = (s) => r.rows.filter((x) => x.sugg === s).length;
  const yn = (b) => (b ? "yes" : "no");
  return [name, "rows " + r.rows.length, "more " + n("more") + " less " + n("less") + " ok " + n("ok"),
    "rebalance " + yn(r.rebalance), "trends " + yn(r.P_),
    "models " + r.models.length + " (share " + yn(r.models.some((m) => m.share)) + ", cap hits " + r.models.reduce((s, m) => s + (m.cap ? m.cap.hits : 0), 0) + ")",
    "other " + r.other.length, "products " + r.surfaces.map((s) => s.key).join(",")].join(" | ");
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const opt = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
  try {
    const sample = loadSample();
    const page = opt("--page");
    const results = page ? runPage(page, sample) : runModule(sample);
    const out = opt("--out") || path.join(__dirname, "expected.json");
    fs.writeFileSync(out, JSON.stringify(build(results), null, 1) + "\n");
    for (const name of Object.keys(results)) console.log(summary(name, results[name]));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}

module.exports = { loadSample, scenarioInput, runPage, runModule, toPlain, build };
