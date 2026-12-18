# Cycle 9 plan: Findings, Suggestions and CSV exports for Conversations (ticket #9)
Approved: 2026-12-17 by owner (run-autopilot, non-interactive). Rows D1 to D17: planner (or manager) recommendation A taken as Manager default, owner to confirm in PR.

## Mission and goal of this cycle

Parent spec: #1 (user stories 14, 15, 16, 19, 20). Ticket: #9. Branch `autopilot/ticket-9-findings-csv` (already joins tickets 2 to 8 and 10 to 12).

Insights states its conclusions about **Conversations** in plain words and lets the admin take the data away:

1. "What the data says" gains up to four findings built from the Conversation report: the top **Project**'s share of usage, the share on the most expensive models, the sub-agents' share, and how many Conversations passed the large-context mark. Each links to the Conversations behind it. A finding shows only above a minimum, only from fully covered **Accounts**, and is worded as an estimate.
2. The "needs more" **Suggestion** of an Account with reports names its largest Projects next to the existing advice, so a bigger plan is not the only advice.
3. Export CSV gains Top Conversations, usage by Project and **Model mix**, following the filters in view, with emails left out for viewers and neutral labels when names are hidden.
4. CSV formula injection is closed for every export (Project and Machine names come from any Reporter key holder).

Value: the admin gets the conclusion ("one Project used 39%", "half the usage ran on Opus") without reading tables, and can analyse the raw figures in a spreadsheet.

What the research found (confirmed in code, not assumed):
- `history` already returns `conversations` (report v 4) built for the caller's role: personal and unmatched rows only for the owner key, `e` (email) stripped for viewers, neutral labels when hide-names is on (`neutralize()` in `supabase/functions/claude-usage/index.ts`). Viewers already get `wt`, `ep` and `cov` (#7 D12). Everything this ticket needs is in that response: `counts`, `cov`, `models` (uncapped, per Account and model), `projects` (<=100 per Account), `agents`, `bigc`, `big_ctx`, `top`, `big`, `hidden_names`. **No server or SQL change is needed.**
- `cov` lists only visible Claude Accounts, and every Account with reports has a row. The page's existing partial rule is `w > 0 && wc < 0.95 * w` (convHtml "Partial picture"). Codex Accounts never have Conversation rows.
- `csvDownload` quotes only cells containing `"`, `,` or newline. A Project named `=HYPERLINK(...)` goes into a spreadsheet as a formula.
- `lock()` does not clear `INS.data`, so for a moment after a key change the export menu could still read the previous key's response (pre-existing gap; fixed in wave 2).
- Weights (`claude_usage_weights`): Fable 5.x and Opus are the two most expensive families of current models; the page groups models into families with `convFam` and `CONV_FAM`.
- Baseline health on this branch: extracted page script passes `node --check`; `node --test tests/reporter/` 161 pass; `npx -y deno@2.1.4 check supabase/functions/claude-usage/index.ts tests/endpoint/*.ts` passes; schema file ends with the cron block.
- Spec #13 will move Insights calculations into their own file, so all findings and CSV logic is pure functions (report data in, plain data out) with thresholds as named constants beside them; HTML rendering is separate.

Size: about one day. One page file plus README. Out of this cycle: any edge function or SQL change, new endpoint tests, Codex.

## Done test for the cycle

All must hold:
- G1 `node --check` on the `<script>` block extracted from `netlify-deploy/index.html`.
- G2 `npx -y deno@2.1.4 check supabase/functions/claude-usage/index.ts tests/endpoint/*.ts` passes (unchanged files, still green).
- G3 `node --test tests/reporter/`: 161 pass.
- G4 the cron block is still last in `supabase/migrations/202612030001_schema.sql`; `git diff --stat` touches only `netlify-deploy/index.html`, `README.md` and this plan folder.
- G5 `git diff --check` clean; no em dash or en dash in added lines: `git diff fdb005a | node -e "const t=require('fs').readFileSync(0,'utf8');const b=t.split('\n').filter(l=>l.startsWith('+')&&/[\u2013\u2014]/.test(l));console.log(b.length);b.forEach(l=>console.log(l))"` prints `0` (the `grep -P '\x{2013}'` form fails on this machine).
- G6 Worked cases: a scratch script (never committed) that copies `sum`, `r1`, `fmtTok`, `CONV_FAM`, `convFam`, `convAgg`, `convBtn`, `convCov`, `convW`, `convAgentTotals` and every new function verbatim from the page, plus `esc` and `const INS = { conv: null };`, reproduces every row of "Worked cases" exactly. The planner ran this code on these cases and got the listed outputs.
- G7 Identity: on a copy of the page outside the repo with a mocked `fetch`, the "What the data says" list's `innerHTML` is byte-for-byte the same as the same mock on the page at `fdb005a`, for each of: `conversations` absent, `null`, `{v:4, any:false}`, `{v:4, any:true}` with no rows in range, and a v 2 report with rows. The mock's account cards carry no weekly meter, so no forecast line depends on the clock.
- G8 Browser check (copy outside the repo, mocked fetch, chrome-devtools, 1280px and 390px, no console errors), as owner, admin, viewer with hide-names off and viewer with hide-names on: the four findings show with the worked case 6 data; each link works (Project and model links narrow the Conversations table and scroll to it; "See the split" and "See them" scroll to and briefly outline their section); a "needs more" Account shows its largest Projects and clicking one narrows the table; each of the three new CSVs downloads with the columns in Slice 2.1 (viewer files have no `email` or `personal`; hidden-names files carry only neutral labels); a Project named `=cmd` opens as text `'=cmd`; Top Conversations follows a click-to-narrow and says so.

## Decisions (owner signs off every row)

| # | Question | Options (recommended first) | Who decides | Sign-off |
|---|----------|-----------------------------|-------------|----------|
| S1 | Spec decisions carried over | New lines in "What the data says" only when reports exist and only when a finding passes a sensible minimum; findings are estimates where they rest on Weighted tokens and are left out for an Account whose coverage is partial; viewers get no cost fields; Project and Machine names hidden from viewers when the admin chooses; personal and unmatched rows owner-only | Owner (spec #1) | Signed in grilling 2026-12-17 |
| D1 | Measure for the shares | A) Share of reported Weighted tokens, each line saying "an estimate from Weighted tokens". The large-context finding is a plain count. B) Share of total tokens (cache reads dominate and hide the expensive models). C) Share of estimated Points (null without an Account, and Points only count covered time) | Planner recommends A | Manager default, owner to confirm in PR |
| D2 | Minimums, as one constant `FIND` | A) At least 5 Conversations from covered Accounts; top Project 25% or more and at least 2 Projects; most expensive models 50% or more; sub-agents 25% or more; 3 or more Conversations past the mark. Percents are rounded to whole numbers before the comparison, so a line never shows a number under its own minimum. B) Stricter (35, 60, 35, 5). C) Looser (15, 40, 15, 1) | Planner recommends A | Manager default, owner to confirm in PR |
| D3 | Which is "the most expensive model" | A) The Fable and Opus families together, one line with each part ("60% ran on the most expensive models (Fable 10%, Opus 50%)"); the link narrows the table to both families. B) Only the single highest-priced family in use (a 2% Fable share would hide a 90% Opus share). C) Per model price from the weights (the page has no model-to-weight patterns; needs a server change) | Planner recommends A | Manager default, owner to confirm in PR |
| D4 | Coverage rule across several Accounts | A) Findings use only Accounts in view that are not partial (the page's own 95% rule), and one extra line names the Accounts left out. When the covered Accounts hold under 50% of the reported Weighted tokens in view, one line says the findings are left out instead. B) No findings at all if any Account in view is partial. C) Use every Account and add a caveat | Planner recommends A | Manager default, owner to confirm in PR |
| D5 | "Not connected" rows (owner only) | A) Left out of findings and of "needs more" (no Account, no coverage); included in the CSVs as account "Not connected". B) Counted in findings | Planner recommends A | Manager default, owner to confirm in PR |
| D6 | Links from each finding | A) Project: the existing click-to-narrow by Project. Models: click-to-narrow by model family, extended to accept `fable+opus`. Sub-agents: scroll to "Main agent and sub-agents" and outline it for 2 seconds. Large context: scroll to "Conversations with a large context" and outline it. B) Add server filters for agent kind and large context (function change; #5 D11 kept agent kind not clickable) | Planner recommends A | Manager default, owner to confirm in PR |
| D7 | Where and in what order | A) After the forecast lines and before the Rebalance line: Project, models, sub-agents, large context, then the "left out" line. B) At the end of the list | Planner recommends A | Manager default, owner to confirm in PR |
| D8 | "Needs more" names what | A) Up to 3 Projects with 10% or more of that Account's reported Weighted tokens, each clickable to narrow, appended after the existing advice; only when the Account's coverage is full; nothing added otherwise. B) Largest Conversations instead (they have no name, only a Project and an id). C) Also when partial, with a caveat | Planner recommends A | Manager default, owner to confirm in PR |
| D9 | What "costs left out for viewers" means for the new CSVs | A) Costs are money. The Conversation report has no money field, so viewers get the same columns minus `email` (and `personal`, owner only); Weighted tokens and Est. Points stay, as on the page (#7 D12). Neutral labels come from the server when hide-names is on. B) Also drop Weighted tokens and Est. Points for viewers | Planner recommends A | Manager default, owner to confirm in PR |
| D10 | Which filters the CSVs follow | A) All three follow range, Team and Account. Only Top Conversations follows click-to-narrow, like its table; the narrowed note says "The Top Conversations CSV export follows this too." Usage by Project and Model mix never narrow, like their tables. B) None follow click-to-narrow. C) All three follow it | Planner recommends A | Manager default, owner to confirm in PR |
| D11 | Rows in the Conversations CSV | A) What the report returns: up to 25 per Account by total tokens, up to 25 by Weighted tokens, plus the large-context list, without duplicates; the menu says "Top Conversations" and README says so. B) Every Conversation (needs a function change to raise `top`) | Planner recommends A | Manager default, owner to confirm in PR |
| D12 | CSV formula injection | A) In the shared helper for every export: a text cell starting with `=`, `+`, `-`, `@`, tab or CR gets a leading apostrophe; numbers and booleans are never changed; CR also triggers quoting. B) Only the new exports. C) Strip the characters | Planner recommends A | Manager default, owner to confirm in PR |
| D13 | Nothing to export | A) A toast ("No Conversation reports in this range." / "...for this selection.") and no file; another toast when the response has no Conversation part. B) A file with only the header | Planner recommends A | Manager default, owner to confirm in PR |
| D14 | Old data after a key change | A) `lock()` also clears `INS.data` and `INS.conv` and bumps `INS.seq`, so no export or late response ever uses the previous key's data. B) Leave as is | Planner recommends A | Manager default, owner to confirm in PR |
| D15 | Server or SQL change | A) None; findings and CSVs read the existing v 4 report. B) Add fields | Planner recommends A | Manager default, owner to confirm in PR |
| D16 | Glossary | A) No new term ("findings" is already in the Insights entry); README updated. B) Add "Finding" | Planner recommends A | Manager default, owner to confirm in PR |
| D17 | Where else the "needs more" reason names Projects (added by manager: "What the data says" shows only the top 3 "needs more" Accounts, but every one has a reason on hover) | A) Also append the plain-text names to the Suggestion hover in the Accounts table (`accountsHtml`), so every "needs more" Account with full coverage shows them; the accounts CSV `reason` column stays as it is (a stable column, and data for it is in the new CSVs). B) Only "What the data says". C) Also the CSV `reason` | Manager recommends A | Manager default, owner to confirm in PR |

## Waves

### Wave 1: findings, "needs more", docs  (parallel: yes)

#### Slice 1.1: findings and "needs more" in the page
- Files owned: `netlify-deploy/index.html` only, these edits and nothing else. Do not touch `csvDownload`, the `insExport` handler, the export `<select>`, `lock()`, `computeIns` or `convHtml` (wave 2 owns the CSV parts).
- Build:
  - Edit 1, CSS: directly after the line starting `.recs { margin: 0;` add `.ins-sec.find-hl { outline: 2px solid var(--accent); outline-offset: 2px; }`
  - Edit 2, pure block: directly after the closing `}` of `function convAgentHtml(C, keep, accs)` and before `/* the plain empty state: nothing reported ever (never) or nothing in the range in view */`, insert this block verbatim:

```js
/* Findings about Conversations for "What the data says" (ticket #9). Pure: report data in, plain data out.
   Shares are whole percents of Weighted tokens, rounded before they are compared with their minimum. */
const FIND = { MIN_CONVS: 5, PROJECT_PCT: 25, PROJECT_MIN: 2, PRICEY_PCT: 50, PRICEY_FAMS: ["fable", "opus"], SUB_PCT: 25, BIG_MIN: 3, COVERED_PCT: 50, FULL: 0.95, MORE_NAMES: 3, MORE_PCT: 10 };
/* the page's own "Partial picture" rule */
function convPartial(x) { return !!x && Number(x.w) > 0 && Number(x.wc) < FIND.FULL * Number(x.w); }
/* keep(a) says whether an Account id is in view; rows with no Account never count */
function convFindings(C, keep) {
  const none = { state: "none", findings: [], left_out: [] };
  if (!C || typeof C !== "object" || !C.any || !(C.v >= 3)) return none;
  const cov = convCov(C), wtBy = new Map();
  (C.models || []).forEach((x) => { if (x && x.a && keep(x.a)) wtBy.set(x.a, (wtBy.get(x.a) || 0) + (Number(x.wt) || 0)); });
  const ok = new Set(), part = [];
  let all = 0, total = 0;
  wtBy.forEach((wt, a) => { all += wt; if (convPartial(cov.get(a))) { if (wt > 0) part.push([a, wt]); } else { ok.add(a); total += wt; } });
  if (!(all > 0)) return none;
  const left = part.sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0)).map((x) => x[0]);
  const inOk = (a) => !!a && ok.has(a);
  const convs = (f) => sum((C.counts || []).filter((x) => x && x.a && f(x.a)), (x) => x.n);
  if (convs((a) => wtBy.has(a)) < FIND.MIN_CONVS) return { state: "too_little", findings: [], left_out: [] };
  if (Math.round(total / all * 100) < FIND.COVERED_PCT) return { state: "partial", findings: [], left_out: left };
  const of = convs(inOk);
  if (of < FIND.MIN_CONVS) return { state: "too_little", findings: [], left_out: [] };
  const out = [];
  const prs = convAgg((C.projects || []).filter((x) => x && inOk(x.a)), (x) => x.pr, (x) => x.pr, "wt").filter((x) => x.wt > 0);
  if (prs.length >= FIND.PROJECT_MIN) {
    const pct = Math.round(prs[0].wt / total * 100);
    if (pct >= FIND.PROJECT_PCT) out.push({ kind: "project", pr: prs[0].key, pct, projects: prs.length });
  }
  const fams = convAgg((C.models || []).filter((x) => x && inOk(x.a)), (x) => convFam(x.m), (x) => convFam(x.m), "wt");
  const parts = FIND.PRICEY_FAMS.map((k) => ({ fam: k, wt: (fams.find((y) => y.key === k) || { wt: 0 }).wt })).filter((p) => p.wt > 0);
  if (parts.length) {
    const pct = Math.round(sum(parts, (p) => p.wt) / total * 100);
    if (pct >= FIND.PRICEY_PCT) out.push({ kind: "model", pct, parts: parts.map((p) => ({ fam: p.fam, pct: Math.round(p.wt / total * 100) })) });
  }
  if (C.v >= 4) {
    const T = convAgentTotals(C, inOk), whole = T ? T.main.wt + T.sub.wt : 0;
    if (whole > 0) { const pct = Math.round(T.sub.wt / whole * 100); if (pct >= FIND.SUB_PCT) out.push({ kind: "sub", pct }); }
  }
  const big = sum((C.bigc || []).filter((x) => x && inOk(x.a)), (x) => x.n);
  if (big >= FIND.BIG_MIN) out.push({ kind: "big", n: big, of, mark: Number(C.big_ctx) || 150000 });
  return { state: "ok", findings: out, left_out: left };
}
/* an Account's largest Projects for its "needs more" line: [] unless it has reports and full coverage */
function convTopProjects(C, id) {
  if (!C || typeof C !== "object" || !C.any || !(C.v >= 3) || !id) return [];
  const c = convCov(C).get(id);
  if (!c || convPartial(c)) return [];
  const total = sum((C.models || []).filter((x) => x && x.a === id), (x) => x.wt);
  if (!(total > 0)) return [];
  return convAgg((C.projects || []).filter((x) => x && x.a === id), (x) => x.pr, (x) => x.pr, "wt")
    .map((x) => ({ pr: x.key, pct: Math.round(x.wt / total * 100) })).filter((x) => x.pr && x.pct >= FIND.MORE_PCT).slice(0, FIND.MORE_NAMES);
}
/* "a", "a and b", "a, b and c", "a, b, c and 2 more" */
function convAnd(list, max) {
  if (list.length > max) return list.slice(0, max).join(", ") + " and " + (list.length - max) + " more";
  return list.length > 1 ? list.slice(0, -1).join(", ") + " and " + list[list.length - 1] : (list[0] || "");
}
/* rendering: one HTML string per line of "What the data says" */
function convFindingsHtml(R, C, accs) {
  if (R.state === "partial") return ["Findings about Conversations are left out: the Accounts with most of the reported usage have reports for only part of their usage. See Coverage of the reports."];
  const hidden = !!C && C.hidden_names === true, out = [];
  const go = (sec, txt) => '<button type="button" class="acct-link" data-find-go="' + sec + '">' + txt + "</button>";
  R.findings.forEach((f) => {
    if (f.kind === "project") out.push((hidden ? "<b>" + esc(f.pr) + "</b>" : "Project <b>" + esc(f.pr) + "</b>") + " used <b>" + f.pct + "%</b> of the reported usage, the most of " + f.projects + " Projects (an estimate from Weighted tokens). " + convBtn("pr", f.pr, "See its Conversations"));
    if (f.kind === "model") out.push("<b>" + f.pct + "%</b> of the reported usage ran on the most expensive models (" + f.parts.map((p) => (CONV_FAM.find((x) => x.k === p.fam) || { label: p.fam }).label + " " + p.pct + "%").join(", ") + "), an estimate from Weighted tokens. Routine work such as searching, reading files and small edits often does as well on Sonnet or Haiku, which use far less of the Limits. " + convBtn("fam", f.parts.map((p) => p.fam).join("+"), "See those Conversations"));
    if (f.kind === "sub") out.push("Sub-agents did <b>" + f.pct + "%</b> of the reported usage (an estimate from Weighted tokens). Each sub-agent builds its own context, so many sub-agents running side by side fill the Limits faster. " + go("conv-ag", "See the split"));
    if (f.kind === "big") out.push("<b>" + f.n + "</b> of " + f.of + " Conversations reached a context of " + esc(fmtTok(f.mark)) + " tokens or more. Every request resends the whole context, so a long Conversation with a large context uses a lot on each turn. " + go("conv-big", "See them"));
  });
  if (out.length && R.left_out.length) {
    const one = R.left_out.length === 1;
    out.push("These findings leave out " + convAnd(R.left_out.map((a) => "<b>" + esc((accs.get(a) || {}).name || "Unnamed") + "</b>"), 3) + ": " + (one ? "its" : "their") + " Conversation reports cover only part of " + (one ? "its" : "their") + " usage. See Coverage of the reports.");
  }
  return out;
}
/* the text added after an Account's "needs more" advice; "" when there is nothing to name */
function convMoreHtml(list) {
  if (!list.length) return "";
  return " Or cut where its usage goes: " + convAnd(list.map((x) => convBtn("pr", x.pr, x.pr) + " (" + x.pct + "%)"), FIND.MORE_NAMES) + (list.length === 1 ? " is its largest Project" : " are its largest Projects") + " in this range (share of its reported usage, an estimate).";
}
```

  - Edit 3, `recsHtml`: change `function recsHtml(c) {` to `function recsHtml(c, C) {`. In the line `more.slice(0, 3).forEach((r) => out.push(... " Consider a bigger plan, a second seat, or moving some work to an account with room."));` change its end to `... with room." + convMoreHtml(convTopProjects(C, r.a.id))));`. Directly before `const rb = c.rebalance;` insert:

```js
  convFindingsHtml(convFindings(C, (a) => !!a && inFilter(c.accs.get(a) || { id: a, team: "" })), C, c.accs).forEach((x) => out.push(x));
```

  - Edit 4, `renderIns`: change `recsHtml(c)` to `recsHtml(c, d.conversations)`. Nothing else in `renderIns`.
  - Edit 5, the `[data-conv-k]` click listener: replace its `if (kind === "fam") { ... }` block with:

```js
  if (kind === "fam") {
    const fams = String(value).split("+");
    label = fams.map((k) => { const f = CONV_FAM.find((x) => x.k === k); return f ? f.label : k; }).join(" and ");
    const C = INS.data.conversations || {};
    models = convAgg((C.models || []).filter((x) => fams.indexOf(convFam(x.m)) >= 0), (x) => x.m, (x) => x.m).slice(0, 50).map((x) => x.key);
  }
```

    For a single family this gives exactly what it gives today.
  - Edit 6, new listener directly after the `[data-conv-sort]` click listener and before `/* tooltip for anything with data-tip */`:

```js
/* a finding's link to a section that has no filter: scroll to it and outline it briefly */
$("insBody").addEventListener("click", (ev) => {
  const b = ev.target.closest("[data-find-go]");
  if (!b) return;
  const el = document.querySelector('.ins-sec[data-sec="' + (b.dataset.findGo === "conv-ag" ? "conv-ag" : "conv-big") + '"]');
  if (!el) return;
  if (el.scrollIntoView) el.scrollIntoView({ block: "start" });
  el.setAttribute("tabindex", "-1");
  el.focus({ preventScroll: true });
  el.classList.add("find-hl");
  setTimeout(() => el.classList.remove("find-hl"), 2000);
});
```

  - Edit 7 (manager, D17): add beside `convMoreHtml` a plain-text twin `function convMoreText(list) { return list.length ? " Largest Projects in this range: " + list.map((x) => x.pr + " " + x.pct + "%").join(", ") + " (share of its reported usage, an estimate)." : ""; }`. In `accountsHtml`, in the Suggestion cell `title="' + esc(r.why) + '"`, use `esc(r.why + (r.sugg === "more" ? convMoreText(convTopProjects(INS.data && INS.data.conversations, r.a.id)) : ""))`. Nothing else in `accountsHtml`. With no reports the title is unchanged.
- Interfaces: `convFindings(C, keep) -> { state: "none" | "too_little" | "partial" | "ok", findings: [{kind:"project", pr, pct, projects} | {kind:"model", pct, parts:[{fam, pct}]} | {kind:"sub", pct} | {kind:"big", n, of, mark}], left_out: [accountId] }`; `convTopProjects(C, accountId) -> [{pr, pct}]`; `convFindingsHtml(R, C, accs) -> [html]`; `convMoreHtml(list) -> html`; `convAnd(list, max)`; `convPartial(covRow)`; `FIND`. `C` is always `INS.data.conversations` (never the narrowed response). Spec #13 moves the pure ones (`FIND`, `convPartial`, `convFindings`, `convTopProjects`, `convAnd`) as they are.
- Edge cases (all handled by the code; add no rules): no Conversation part, old function or `any:false` give no line and no suffix, so output is unchanged (G7); report v 2 gives nothing (no Weighted tokens, no coverage; admins already see the "older database" note); v 3 gives no sub-agent line; Codex Accounts have no reports, so nothing changes for them; Team or Account filter narrows findings to the Accounts in view; hidden names: the label already reads "Project 7QKD2M", so no "Project" prefix is added, and clicking it narrows through the server's label mapping; hostile names are escaped by `esc` and `convBtn`; the link buttons wrap inside the list item at 390px like other `acct-link` buttons; an Account in view whose Conversation rows belong to a removed Account show as unmatched and never count.
- Skills to read: `build-with-the-user-in-mind`, `verify-before-done`, `browser-verification`.
- Done when: G1, G5 and G6 (rows 1 to 13, 16, 17) pass; G7 passes; in the browser the four findings and the "needs more" suffix render for worked case 6 data and each link works at 1280px and 390px with no console errors. Paste the G6 output in the hand-off.

#### Slice 1.2: README
- Files owned: `README.md` only.
- Build: (a) In the "What the data says" bullet (the line starting `- **What the data says:**`), append at the very end of that line (it ends `where usage goes`): `; when Conversation reports exist, findings about them (the top Project's share, the share on the most expensive models Fable and Opus, the sub-agents' share, and how many Conversations passed the large-context mark), each shown only above a minimum (25%, 50%, 25%, 3 Conversations, from at least 5 Conversations), estimated from Weighted tokens, left out for Accounts whose reports cover only part of their usage, and linking to the Conversations behind it; and a Needs more account with reports also names its largest Projects`. (b) In the `**Export CSV**` paragraph, after `or every blocked stretch.` add: ` With Conversation reports it also downloads the top Conversations (the ones the report returns: up to 25 per account by total tokens and 25 by Weighted tokens, plus the large-context list; it follows a click on a Project, model family or Machine), usage by Project and the Model mix, per account. View-only links get the same files without emails, and with neutral labels when names are hidden. Text that a spreadsheet would read as a formula (starting with =, +, -, @) is written with a leading apostrophe.`
- Interfaces: wording must match Slice 1.1 and 2.1 numbers and names.
- Edge cases: other lines of README stay byte-for-byte; no em or en dash.
- Skills to read: `matt-pocock:domain-modeling` (glossary words).
- Done when: `git diff README.md` shows only those two insertions; G5 clean.

### Wave 2: CSV exports and safe cells  (parallel: no)

#### Slice 2.1: three Conversation CSVs, formula-safe cells, clean key change
- Files owned: `netlify-deploy/index.html` only: `csvDownload`, the `insExport` handler, the export `<select>`, one note in `convHtml`, `lock()`. Builds on wave 1's file; do not touch wave 1 code.
- Build:
  - Edit 1, `<select id="insExport">`: after `<option value="events">Times blocked by a limit</option>` add `<option value="conv">Top Conversations</option>`, `<option value="conv_projects">Usage by Project</option>`, `<option value="conv_models">Model mix</option>` (one per line, same indent).
  - Edit 2, directly before `/* CSV exports */` insert verbatim:

```js
/* CSV: one cell. Text that a spreadsheet would read as a formula gets a leading apostrophe; numbers stay as they are. */
function csvCell(v) {
  let t = v == null ? "" : String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(t)) t = "'" + t;
  return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
}
/* the three Conversation CSVs. kind: "conv" | "conv_projects" | "conv_models". keep(a) as in convHtml (a may be null).
   who: { admin, owner }. acct(a) gives { account, team }. Returns null when there is no report, else { name, cols, rows }. */
function convCsv(kind, C, keep, who, acct) {
  if (!C || typeof C !== "object") return null;
  const n = (v) => v == null || v === "" ? "" : Number(v);
  const cmp = (x, y) => x < y ? -1 : x > y ? 1 : 0;
  const W = convW(C), sk = W ? "wt" : "tot";
  const base = (x) => ({ requests: n(x.req), input_tokens: n(x.in), cache_write_tokens: n(x.cw), cache_read_tokens: n(x.cr), output_tokens: n(x.out), total_tokens: n(x.tot), weighted_tokens_estimate: n(x.wt), estimated_points: n(x.ep) });
  const TOK = ["requests", "input_tokens", "cache_write_tokens", "cache_read_tokens", "output_tokens", "total_tokens"];
  if (kind === "conv") {
    const seen = new Set(), list = [], mark = Number(C.big_ctx) || 150000;
    (C.top || []).concat(C.big || []).forEach((r) => {
      if (!r || !keep(r.a || null)) return;
      const k = r.c + "|" + (r.a || "");
      if (!seen.has(k)) { seen.add(k); list.push(r); }
    });
    list.sort((x, y) => (Number(y[sk]) || 0) - (Number(x[sk]) || 0) || (Number(y.tot) || 0) - (Number(x.tot) || 0) || cmp(String(x.start), String(y.start)) || cmp(String(x.c), String(y.c)));
    const cols = ["conversation_id", "project", "machine", "account", "team"].concat(who.admin ? ["email"] : [], who.owner ? ["personal"] : [],
      ["models", "started", "ended", "minutes"], TOK, ["largest_context", "large_context", "sub_agent_requests", "sub_agent_tokens", "sub_agent_weighted_tokens_estimate", "weighted_tokens_estimate", "estimated_points", "tool_calls", "tool_errors"]);
    return { name: "conversations-top", cols, rows: list.map((r) => Object.assign(base(r), acct(r.a || null), {
      conversation_id: r.c, project: r.pr, machine: r.mc, email: r.e || "", personal: !!r.p, models: (r.ms || []).join("; "), started: r.start, ended: r.end, minutes: n(r.mins),
      largest_context: n(r.ctx), large_context: (Number(r.ctx) || 0) >= mark, sub_agent_requests: n(r.sreq), sub_agent_tokens: n(r.stot), sub_agent_weighted_tokens_estimate: n(r.swt),
      tool_calls: n(r.tools), tool_errors: n(r.terr) })) };
  }
  if (kind === "conv_projects") {
    const list = (C.projects || []).filter((x) => x && keep(x.a || null)).slice()
      .sort((x, y) => (Number(y[sk]) || 0) - (Number(x[sk]) || 0) || (Number(y.tot) || 0) - (Number(x.tot) || 0) || cmp(String(x.pr), String(y.pr)) || cmp(String(x.a || ""), String(y.a || "")));
    return { name: "conversations-by-project", cols: ["project", "account", "team", "conversations"].concat(TOK, ["largest_context", "weighted_tokens_estimate", "estimated_points"]),
      rows: list.map((x) => Object.assign(base(x), acct(x.a || null), { project: x.pr, conversations: n(x.n), largest_context: n(x.ctx) })) };
  }
  if (kind === "conv_models") {
    const list = (C.models || []).filter((x) => x && keep(x.a || null));
    const at = new Map();
    list.forEach((x) => at.set(x.a || "", (at.get(x.a || "") || 0) + (Number(x.tot) || 0)));
    const rows = list.map((x) => Object.assign(base(x), acct(x.a || null), { model: x.m, family: (CONV_FAM.find((f) => f.k === convFam(x.m)) || {}).label || "Other", conversations: n(x.n),
      share_of_account_tokens_pct: at.get(x.a || "") > 0 ? r1((Number(x.tot) || 0) / at.get(x.a || "") * 100) : "" }));
    rows.sort((x, y) => cmp(x.account, y.account) || cmp(x.team, y.team) || (Number(y.total_tokens) || 0) - (Number(x.total_tokens) || 0) || cmp(String(x.model), String(y.model)));
    return { name: "conversations-model-mix", cols: ["account", "team", "model", "family", "conversations"].concat(TOK, ["share_of_account_tokens_pct", "weighted_tokens_estimate", "estimated_points"]), rows };
  }
  return null;
}
```

  - Edit 3, `csvDownload`: delete the line `const cell = (v) => { ... };` and in the next line change `cols.map((c) => cell(r[c]))` to `cols.map((c) => csvCell(r[c]))`. Nothing else.
  - Edit 4, `insExport` handler: directly after `if (!kind || !INS.data) return;` and before `const c = computeIns(INS.data);` insert:

```js
  if (kind === "conv" || kind === "conv_projects" || kind === "conv_models") {
    const accs = insAccounts(INS.data);
    const keep = (a) => a ? inFilter(accs.get(a) || { id: a, team: "" }) : INS.filter === "";
    const F = INS.conv;
    const src = kind === "conv" && F && F.state === "ok" && F.forData === INS.data && F.data && F.data.conversations ? F.data.conversations : INS.data.conversations;
    const acct = (a) => a ? { account: (accs.get(a) || {}).name || "Unnamed", team: (accs.get(a) || {}).team || "" } : { account: "Not connected", team: "" };
    const out = convCsv(kind, src, keep, { admin: isAdmin(), owner: isOwner() }, acct);
    if (!out) { toast("This report has no Conversation part yet, so there is nothing to export."); return; }
    if (!out.rows.length) { toast("No Conversation reports in this range" + (INS.filter || (kind === "conv" && F) ? " for this selection" : "") + "."); return; }
    csvDownload(out.name, out.cols, out.rows);
    return;
  }
```

  - Edit 5, `convHtml` narrowed note: in the line `note += '<p class="note">Showing only ' + lab + ". " + (F.kind === "fam" ? ... : "") + '<button type="button" class="acct-link" data-conv-clear>Show all</button></p>';` insert `"The Top Conversations CSV export follows this too. " +` directly before `'<button type="button" class="acct-link" data-conv-clear>`.
  - Edit 6, `lock()`: directly after the line `if (INS.open) showIns(false);` add `INS.data = null; INS.conv = null; INS.seq++;`.
- Interfaces: `csvCell(v) -> string`; `convCsv(kind, C, keep, who, acct) -> null | { name, cols, rows }`. Data comes only from `INS.data` (the current key's response) or the current narrowed response bound to it (`F.forData === INS.data`). Columns:
  - `conversations-top`: conversation_id, project, machine, account, team, [email: admin and owner], [personal: owner], models, started, ended, minutes, requests, input_tokens, cache_write_tokens, cache_read_tokens, output_tokens, total_tokens, largest_context, large_context, sub_agent_requests, sub_agent_tokens, sub_agent_weighted_tokens_estimate, weighted_tokens_estimate, estimated_points, tool_calls, tool_errors.
  - `conversations-by-project`: project, account, team, conversations, requests, input_tokens, cache_write_tokens, cache_read_tokens, output_tokens, total_tokens, largest_context, weighted_tokens_estimate, estimated_points.
  - `conversations-model-mix`: account, team, model, family, conversations, requests, input_tokens, cache_write_tokens, cache_read_tokens, output_tokens, total_tokens, share_of_account_tokens_pct, weighted_tokens_estimate, estimated_points.
- Edge cases: older report (v 2 or 3): missing figures export as empty cells; no Conversation part: toast, no file; viewers never have `e`, unmatched or personal rows (server), and get neutral labels when hidden (server); estimated_points is empty for "Not connected" rows; the existing exports change only where a text cell starts with `=`, `+`, `-`, `@`, tab or CR (numbers such as negative values are numbers and untouched); a role or key change mid-download is impossible to mix because `lock()` drops the old data.
- Skills to read: `verify-before-done`, `browser-verification`, `standard-security-fortress` (CSV injection section if present).
- Done when: G1 to G6 (rows 14 and 15) pass; in the browser each of the three files downloads for owner, admin and viewer (hide-names off and on) with the columns above, Top Conversations follows a narrowed table, an empty selection gives the toast, and after "Lock" then signing in with the view key an export never contains admin emails. Paste file heads in the hand-off.

## Worked cases

Run with the G6 script. `all = () => true`; `accs = new Map([["A1",{name:"Ada"}],["A2",{name:"Ben"}],["A3",{name:"Cy"}]])`.

Fixtures:
- `BASE()`: `{v:4, any:true, big_ctx:150000, counts:[{a:"A1",n:8},{a:"A2",n:4}], cov:[{a:"A1",w:40,wc:40,act:600,actc:600,wt:1000},{a:"A2",w:20,wc:20,act:300,actc:300,wt:600}], models:[{a:"A1",m:"claude-opus-5-5",n:6,tot:6000,wt:600},{a:"A1",m:"claude-sonnet-5-5",n:4,tot:8000,wt:400},{a:"A2",m:"claude-opus-5-5",n:2,tot:2000,wt:200},{a:"A2",m:"claude-haiku-5-5",n:3,tot:9000,wt:400}], projects:[{a:"A1",pr:"api",n:4,tot:5000,wt:480},{a:"A1",pr:"web",n:3,tot:4000,wt:320},{a:"A1",pr:"docs",n:1,tot:5000,wt:200},{a:"A2",pr:"web",n:2,tot:6000,wt:300},{a:"A2",pr:"cli",n:2,tot:5000,wt:300}], agents:[{a:"A1",ag:"main",tot:10000,wt:700},{a:"A1",ag:"sub",tot:4000,wt:300},{a:"A2",ag:"main",tot:9000,wt:500},{a:"A2",ag:"sub",tot:2000,wt:100}], bigc:[{a:"A1",n:2},{a:"A2",n:1}], top:[], big:[]}`
- `ONE(p, m, s, b, n)`: one fully covered Account A1 with 1000 Weighted tokens: `{v:4, any:true, big_ctx:150000, counts:[{a:"A1",n}], cov:[{a:"A1",w:50,wc:50,act:100,actc:100,wt:1000}], models:[{a:"A1",m:"claude-opus-5-5",n:1,tot:m*10,wt:m},{a:"A1",m:"claude-sonnet-5-5",n:1,tot:(1000-m)*10,wt:1000-m}].filter(x=>x.wt>0), projects:[{a:"A1",pr:"p1",n:1,tot:1,wt:p}] plus p2..p5 each {n:1,tot:1,wt:(1000-p)/4}, agents:[{a:"A1",ag:"main",tot:1,wt:1000-s},{a:"A1",ag:"sub",tot:1,wt:s}], bigc: b ? [{a:"A1",n:b}] : []}`

| # | Case | Input | Expected |
|---|------|-------|----------|
| 1 | No reports | `convFindings(x, all)` for x = `undefined`, `null`, `{v:4,any:false,counts:[],models:[]}`, `{v:4,any:true,counts:[],models:[],cov:[]}`, `BASE()` with `v:2` | all `{"state":"none","findings":[],"left_out":[]}`; `convFindingsHtml` gives `[]`; `convTopProjects(undefined,"A1")` is `[]` and `convMoreHtml([])` is `""` (so recsHtml is unchanged, G7) |
| 2 | Below every minimum | `ONE(244, 494, 244, 2, 5)` | `{"state":"ok","findings":[],"left_out":[]}` (24%, 49%, 24%, 2) |
| 3 | Just at every minimum | `ONE(245, 495, 245, 3, 5)` | findings `[{"kind":"project","pr":"p1","pct":25,"projects":5},{"kind":"model","pct":50,"parts":[{"fam":"opus","pct":50}]},{"kind":"sub","pct":25},{"kind":"big","n":3,"of":5,"mark":150000}]` |
| 4 | Too few Conversations | `ONE(600, 900, 600, 5, 4)` | `{"state":"too_little","findings":[],"left_out":[]}` |
| 5 | Only one Project | `ONE(1000, 900, 0, 0, 9)` with `projects` = `[{a:"A1",pr:"p1",n:9,tot:1,wt:1000}]` | only `{"kind":"model","pct":90,"parts":[{"fam":"opus","pct":90}]}` |
| 6 | Two Accounts, all covered | `BASE()` | `[{"kind":"project","pr":"web","pct":39,"projects":4},{"kind":"model","pct":50,"parts":[{"fam":"opus","pct":50}]},{"kind":"sub","pct":25},{"kind":"big","n":3,"of":12,"mark":150000}]`, left_out `[]`. HTML line 1: `Project <b>web</b> used <b>39%</b> of the reported usage, the most of 4 Projects (an estimate from Weighted tokens). <button type="button" class="acct-link" data-conv-k="pr" data-conv-v="web" aria-pressed="false">See its Conversations</button>`; line 4 starts `<b>3</b> of 12 Conversations reached a context of 150K tokens or more.` and ends `data-find-go="conv-big">See them</button>` |
| 7 | One Account partial | `BASE()` with `cov[1].wc = 18.9` | `[{"kind":"project","pr":"api","pct":48,"projects":3},{"kind":"model","pct":60,"parts":[{"fam":"opus","pct":60}]},{"kind":"sub","pct":30}]`, left_out `["A2"]`; last HTML line `These findings leave out <b>Ben</b>: its Conversation reports cover only part of its usage. See Coverage of the reports.` With `wc = 19` instead: same as case 6 (19 is exactly 95%) |
| 8 | Most usage partial | `BASE()` with `cov[0].wc = 10` | `{"state":"partial","findings":[],"left_out":["A1"]}`; HTML `["Findings about Conversations are left out: the Accounts with most of the reported usage have reports for only part of their usage. See Coverage of the reports."]` |
| 9 | Account filter | `BASE()`, keep `a => a === "A1"` | same findings as case 7, left_out `[]` |
| 10 | Both providers in view | `BASE()`, keep allows A1, A2 and Codex A3 (no rows) | same as case 6; `convTopProjects(BASE(),"A3")` is `[]` |
| 11 | Viewer, hidden names | `BASE()` with `hidden_names:true` and pr api, web, docs, cli renamed `Project QK7D2M`, `Project ZZ4A2B`, `Project DOCS22`, `Project CLI777` | project finding `pr:"Project ZZ4A2B"`, HTML starts `<b>Project ZZ4A2B</b> used <b>39%</b>` (no extra "Project"); `convMoreHtml(convTopProjects(C,"A1"))` names `Project QK7D2M` (48%), `Project ZZ4A2B` (32%) and `Project DOCS22` (20%) |
| 12 | "Needs more" | `convTopProjects(BASE(), id)` | A1 `[{"pr":"api","pct":48},{"pr":"web","pct":32},{"pr":"docs","pct":20}]`, HTML `" Or cut where its usage goes: <button ... data-conv-v="api" ...>api</button> (48%), <button ...>web</button> (32%) and <button ...>docs</button> (20%) are its largest Projects in this range (share of its reported usage, an estimate)."`; A2 `[{"pr":"web","pct":50},{"pr":"cli","pct":50}]`; A2 with `cov[1].wc = 1`: `[]`; A1 with its Projects replaced by 12 equal ones: `[]`; A1 with Projects solo 950 and tiny 50: `" Or cut where its usage goes: <button ...>solo</button> (95%) is its largest Project in this range (share of its reported usage, an estimate)."` |
| 13 | Hostile name | `BASE()` with both `web` rows renamed `<img src=x onerror=alert(1)>` | HTML line 1 `Project <b>&lt;img src=x onerror=alert(1)&gt;</b> used <b>39%</b> ...data-conv-v="&lt;img src=x onerror=alert(1)&gt;"...`; "needs more" for A1 shows it escaped (32%); `convFindingsHtml({state:"ok",findings:[{kind:"sub",pct:30}],left_out:["X"]}, {}, new Map([["X",{name:"<b>Eve</b>"}]]))[1]` is `These findings leave out <b>&lt;b&gt;Eve&lt;/b&gt;</b>: its Conversation reports cover only part of its usage. See Coverage of the reports.` |
| 14 | `csvCell` | text `=1+2`, `+SUM(A1)`, `-2+3`, `@cmd`, `\tx`, `\r=x`, `a,b`, `=HYPERLINK("http://x")`, `Project 7QKD2M`; numbers -5, 0, 3.5; null, undefined, true | `'=1+2`, `'+SUM(A1)`, `'-2+3`, `'@cmd`, `'\tx`, `"'\r=x"`, `"a,b"`, `"'=HYPERLINK(""http://x"")"`, `Project 7QKD2M`; `-5`, `0`, `3.5`; empty, empty, `true` |
| 15 | `convCsv` | `BASE()` plus `top` = c1 (A1, `e:"ada@x.io"`, pr `=cmd`, mc mac, ms opus and sonnet, start `2026-12-15T09:00:00+00:00`, end `...10:00:00+00:00`, mins 60, req 10, in 1, cw 2, cr 3, out 4, tot 10, wt 50, ep 1.25, ctx 160000, tools 3, terr 1, stot 4, swt 20, sreq 2) and c2 (a null, e `who@x.io`, pr web, mc pc, ms haiku, start `2026-12-16T09:00:00+00:00`, end `...09:30:00+00:00`, mins 30, req 1, in 1, cw 0, cr 0, out 1, tot 2, wt 80, ep null, ctx 1000, tools 0, terr 0, stot 0, swt 0, sreq 0); `big` = copy of c1 without e; acct gives team "T" | owner `conv`: 2 rows, c2 first (wt 80): `c2,web,pc,Not connected,,who@x.io,false,claude-haiku-5-5,2026-12-16T09:00:00+00:00,2026-12-16T09:30:00+00:00,30,1,1,0,0,1,2,1000,false,0,0,0,80,,0,0` then `c1,'=cmd,mac,Ada,T,ada@x.io,false,claude-opus-5-5; claude-sonnet-5-5,2026-12-15T09:00:00+00:00,2026-12-15T10:00:00+00:00,60,10,1,2,3,4,10,160000,true,2,4,20,50,1.25,3,1`. Viewer (`who` false, keep `a => !!a`): no email or personal column, 1 row. `conv_projects` (admin): order api/Ada 480, web/Ada 320, web/Ben 300, cli/Ben 300, docs/Ada 200. `conv_models` keep A2: `Ben,T,claude-haiku-5-5,Haiku,3,,,,,,9000,81.8,400,` then `Ben,T,claude-opus-5-5,Opus,2,,,,,,2000,18.2,200,`. `convCsv("conv", null, ...)` is `null` |
| 16 | Both expensive families | `ONE(300, 500, 0, 0, 6)`, Sonnet wt set to 400, plus `{a:"A1",m:"claude-fable-5-2",n:1,tot:10,wt:100}` | `{"kind":"model","pct":60,"parts":[{"fam":"fable","pct":10},{"fam":"opus","pct":50}]}`, HTML `... ran on the most expensive models (Fable 10%, Opus 50%) ...data-conv-v="fable+opus"...See those Conversations</button>`; clicking it shows "Showing only <b>Fable and Opus</b> models." |
| 17 | Many left out | left_out A1, A2, A3, A4 | `These findings leave out <b>Ada</b>, <b>Ben</b>, <b>Cy</b> and 1 more: their Conversation reports cover only part of their usage. See Coverage of the reports.` |

## Risks and things out of scope

Risks:
- The minimums are judgement calls (D2); real data may show a line too often or too rarely. They sit in one constant so a later change is one line.
- Fable and Opus as "the most expensive models" is a family rule; an old Opus 4 weighs more than Fable but is still in the Opus family, so the line stays right.
- The Top Conversations CSV is not every Conversation (D11). README and the menu label say "Top"; a full export needs a function change later.
- The apostrophe prefix changes how a cell like `-` reads in the existing exports if one ever appears as text; today none do (all such figures are numbers).
- Wave 2 edits the same file as wave 1, so it starts only after wave 1 is committed.

Out of scope: any edge function or SQL change and new endpoint tests; narrowing by agent kind or by large context on the server; Codex Conversations; moving the pure functions to their own file (spec #13); a full Conversations export; findings about Machines.
