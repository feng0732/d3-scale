// Reproducible boundary probe for d3-scale@4.0.3 scaleLog zero/negative behavior.
//
// Run from the project root:
//   node repro/log-zero-boundary-probe.mjs
//
// Imports the library SOURCE (src/index.js) — the same code exercised by
// test/log-test.js (vitest aliases "d3-scale" to src/index.js). No network,
// no containers, no DOM. The archived output is
// repro/log-zero-boundary-output.txt (regenerate by rerunning and redirecting).
// The script ends with a PASS/FAIL ledger and exits non-zero if any ledger
// expectation contradicts the observed runtime behavior.

import {scaleLog, scaleSymlog, scaleDivergingLog} from "../src/index.js";
import {interpolateNumber} from "d3-interpolate";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {dirname, join} from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

// ---- formatting helpers ---------------------------------------------------

function fmt(v) {
  if (v === null) return "null";
  if (v === undefined) return "undefined";
  if (typeof v === "number") {
    if (Number.isNaN(v)) return "NaN";
    if (v === Infinity) return "+Infinity";
    if (v === -Infinity) return "-Infinity";
    if (Object.is(v, -0)) return "-0";
    return String(v);
  }
  if (typeof v === "string") return v; // raw label; callers quote via list fmt
  if (typeof v === "boolean") return String(v);
  if (typeof v === "function") return "[function]";
  try { return JSON.stringify(v); } catch { return String(v); }
}

const q = v => (typeof v === "string" ? JSON.stringify(v) : fmt(v));

function fmtList(xs, max = 40) {
  const a = Array.from(xs);
  const head = a.slice(0, max).map(q).join(", ");
  return `[${head}${a.length > max ? `, … +${a.length - max} more` : ""}] (n=${a.length})`;
}

const domLabel = d => `[${d.map(fmt).join(", ")}]`;

let section = 0;
function title(name) {
  section += 1;
  console.log(`\n===== S${section} ${name} =====`);
}
function line(label, value) {
  console.log(`  ${label.padEnd(36)} = ${fmt(value)}`);
}
function kv(obj) {
  for (const [k, v] of Object.entries(obj)) line(k, v);
}

function safe(fn) {
  try { return {threw: false, value: fn()}; }
  catch (e) { return {threw: true, value: `THROW ${e.name}: ${e.message}`}; }
}

const log = (domain, opts = {}) => {
  const s = scaleLog().domain(domain);
  if (opts.clamp) s.clamp(true);
  if (opts.unknown !== undefined) s.unknown(opts.unknown);
  if (opts.base !== undefined) s.base(opts.base);
  return s;
};

const INPUTS = [-100, -10, -5, -1, -0.1, -0, 0, 0.1, 1, 2, 5, 10, 100,
  NaN, null, undefined, "5", "not-a-number", "", true, false, Infinity, -Infinity];

function forwardTable(s, inputs = INPUTS) {
  const out = {};
  for (const x of inputs) out[`scale(${fmt(x)})`] = safe(() => s(x)).value;
  return out;
}
function invertTable(s, ys) {
  const out = {};
  for (const y of ys) out[`invert(${fmt(y)})`] = safe(() => s.invert(y)).value;
  return out;
}

const ledger = [];
function check(kind, ok, evidence) {
  ledger.push({kind, ok, evidence});
  console.log(`  [${ok ? "CONFIRMED" : "MISMATCH "}] ${kind}`);
  console.log(`            ${evidence}`);
}

// ---- S0 environment --------------------------------------------------------

title("environment");
console.log(`  d3-scale version : ${pkg.version} (source src/, branch task/490 @ 69056cd)`);
console.log(`  node             : ${process.version}`);
console.log(`  d3-interpolate   : ${JSON.parse(readFileSync(join(root, "node_modules/d3-interpolate/package.json"), "utf8")).version}`);
console.log(`  d3-array         : ${JSON.parse(readFileSync(join(root, "node_modules/d3-array/package.json"), "utf8")).version}`);

// ---- S1 positive domain ----------------------------------------------------

title("positive domain [1,10] — forward / inverse paths");
{
  const s = log([1, 10]);
  kv(forwardTable(s, [1, 2, 3.162277660168379, 5, 10, 0.5, 0, -0, -1, -5, -10, NaN, null, undefined, "5", "abc", "", true, false, Infinity, -Infinity]));
  console.log("  -- invert --");
  kv(invertTable(s, [-Infinity, -1, -0.3010299956639812, 0, 0.5, 0.6989700043360189, 1, 1.3010299956639813, 2, Infinity, NaN, null, undefined, "0.5", "#999"]));
  console.log("  -- round trip invert(scale(x)) --");
  for (const x of [1, 5, 10, 0]) {
    const y = s(x);
    const back = s.invert(y);
    console.log(`  rt x=${fmt(x).padEnd(4)} scale=${fmt(y).padEnd(12)} invert=> ${fmt(back).padEnd(12)} Object.is(back,x)=${Object.is(back, x)}`);
  }
}

title("positive domain [1,10] with clamp(true)");
{
  const s = log([1, 10], {clamp: true});
  kv(forwardTable(s, [0, -0, -1, -5, 1, 5, 10, 15, NaN, null]));
  console.log("  -- invert with clamp --");
  kv(invertTable(s, [-1, 0, 0.69897, 1, 1.5]));
}

title("unknown strategy on positive domain — .unknown(\"N/A\")");
{
  const s = log([1, 10], {unknown: "N/A"});
  kv(forwardTable(s, [null, undefined, NaN, "bad", "", 0, -0, -1, -5, 5]));
  console.log(`  default unknown getter on fresh scaleLog(): ${fmt(scaleLog().unknown())}`);
}

title("color range ['#ffffff','#000000'] — invalid coordinates serialize as endpoint/NaN colors");
{
  const s = scaleLog().domain([1, 10]).range(["#ffffff", "#000000"]);
  for (const x of [1, 5, 10, 0, -1]) console.log(`  color scale(${fmt(x)}) = ${q(safe(() => s(x)).value)}`);
  const sc = scaleLog().domain([1, 10]).range(["#ffffff", "#000000"]).clamp(true);
  for (const x of [0, -1]) console.log(`  clamped color scale(${fmt(x)}) = ${q(safe(() => sc(x)).value)}`);
  const {rgb} = await import("d3-color");
  for (const [r, g, b] of [[NaN, NaN, NaN], [Infinity, Infinity, Infinity], [Infinity, -Infinity, -Infinity]]) {
    console.log(`  d3-color rgb(${r},${g},${b}).toString() = ${q(rgb(r, g, b).toString())}`);
  }
}

// ---- S2 negative-only domain ----------------------------------------------

title("negative-only domain [-100,-1] — reflected transform path");
{
  const s = log([-100, -1]);
  kv(forwardTable(s, [-100, -50, -10, -5, -1, -0.1, -0, 0, 1, 50, 100, NaN, null, Infinity, -Infinity]));
  console.log("  -- invert --");
  kv(invertTable(s, [-Infinity, -1, 0, 0.1505149978319906, 0.5, 1, 2, Infinity, NaN, null]));
  console.log("  -- round trip at zero boundary --");
  for (const x of [-100, -50, -1, 0]) {
    const y = s(x);
    const back = s.invert(y);
    console.log(`  rt x=${fmt(x).padEnd(5)} scale=${fmt(y).padEnd(12)} invert=> ${fmt(back).padEnd(8)} Object.is(back,x)=${Object.is(back, x)}`);
  }
  console.log(`  ticks()                    = ${fmtList(s.ticks())}`);
  console.log(`  ticks().map(tickFormat(Inf)) = ${fmtList(s.ticks().map(s.tickFormat(Infinity)))}`);
  const f10 = s.tickFormat(10);
  console.log(`  ticks().map(tickFormat(10))  = ${fmtList(s.ticks().map(t => f10(t)))}`);
}

title("negative domains — ticks and nice");
{
  console.log(`  [-10,-1] ticks()      = ${fmtList(log([-10, -1]).ticks())}`);
  console.log(`  [-1,-10] ticks()      = ${fmtList(log([-1, -10]).ticks())}`);
  console.log(`  [-0.1,-0.01] ticks()  = ${fmtList(log([-0.1, -0.01]).ticks())}`);
  for (const d of [[-123.1, -1.5], [-0.7, -0.011], [-100, -1], [-123.1, -1.5, -0.5]]) {
    console.log(`  nice(${domLabel(d)}) => domain ${fmtList(scaleLog().domain(d).nice().domain(), 8)}`);
  }
}

// ---- S3 zero-touch / cross-zero matrix ------------------------------------

title("zero-touch and cross-zero domain matrix");
const MATRIX = [
  [1, 10],        // control: strictly positive
  [0, 10],        // zero at low endpoint, ascending
  [10, 0],        // zero at high endpoint, descending
  [0, 1],
  [1, 0],
  [0, -10],       // first endpoint is +0 (sign test d[0] < 0 is false)
  [-10, 0],       // reflected mode, zero at high endpoint
  [-10, 10],      // cross zero, ascending
  [10, -10],      // cross zero, descending
  [-1, 1],
  [0, 0],         // degenerate
  [-0, -10]       // explicit negative zero as first endpoint (JSON labels it 0)
];
const MATRIX_INPUTS = [-10, -1, 0, 1, 10, NaN, null];
const MATRIX_YS = [-1, 0, 0.5, 1];

for (const d of MATRIX) {
  console.log(`\n  --- domain ${domLabel(d)} ---`);
  const s = log(d);
  console.log(`  domain() after set  = ${fmtList(s.domain(), 4)}`);
  console.log(`  forward  ${MATRIX_INPUTS.map(x => `${fmt(x)}:${fmt(safe(() => s(x)).value)}`).join("  ")}`);
  console.log(`  inverse  ${MATRIX_YS.map(y => `y=${fmt(y)}->${fmt(safe(() => s.invert(y)).value)}`).join("  ")}`);
  const t = safe(() => s.ticks());
  console.log(`  ticks()  ${t.threw ? fmt(t.value) : fmtList(t.value, 24)}`);
  const labels = safe(() => {
    const f = s.tickFormat(10);
    return s.ticks().map(x => f(x));
  });
  console.log(`  labels(10) ${labels.threw ? fmt(labels.value) : fmtList(labels.value, 24)}`);

  const n = scaleLog().domain(d).nice();
  const nd = safe(() => n.domain());
  console.log(`  nice() domain       = ${nd.threw ? fmt(nd.value) : fmtList(nd.value, 6)}`);
  if (!nd.threw) {
    console.log(`  nice forward        ${MATRIX_INPUTS.slice(1, 6).map(x => `${fmt(x)}:${fmt(safe(() => n(x)).value)}`).join("  ")}`);
    const nt = safe(() => n.ticks());
    console.log(`  nice ticks()        ${nt.threw ? fmt(nt.value) : fmtList(nt.value, 12)}`);
  }
}

// ---- S4 chart-facing snapshot ---------------------------------------------

title("axis snapshot — exactly the arrays a d3-axis-style renderer consumes");
function axisSnapshot(domain, count = 10) {
  const s = log(domain);
  const ticks = s.ticks(count);
  const f = s.tickFormat(count);
  return {
    domain: s.domain().map(fmt),
    tickCount: ticks.length,
    ticks: ticks.map(fmt),
    labels: ticks.map(t => f(t))
  };
}
for (const d of [[1, 10], [0.1, 100], [-100, -1], [-10, -1], [0, 10], [10, 0], [-10, 0], [-10, 10], [-1, 1], [0, 0]]) {
  const snap = safe(() => axisSnapshot(d));
  console.log(`  axis(${domLabel(d)}, 10) = ${snap.threw ? fmt(snap.value) : JSON.stringify(snap.value)}`);
}

title("tickFormat on an empty-tick (degenerate) scale");
{
  const s = log([-1, 1]); // test/log-test.js locks ticks() === []
  console.log(`  ticks().length = ${s.ticks().length}; k = ${Math.max(1, 10 * 10 / s.ticks().length)}`);
  const f = s.tickFormat(10);
  for (const d of [0, -0, -1, 1, 5, NaN]) console.log(`    tickFormat(10)(${fmt(d).padEnd(4)}) = ${q(f(d))}`);
  const fi = s.tickFormat(Infinity);
  for (const d of [0, -1, 1, -5]) console.log(`    tickFormat(Infinity)(${fmt(d).padEnd(3)}) = ${q(fi(d))}`);
}

title("unknown sentinel equal to 0 cannot intercept log-domain failures");
{
  const s = log([1, 10], {unknown: 0});
  for (const x of [null, NaN, "bad", 0, -1, -5]) console.log(`  unknown=0 scale(${fmt(x).padEnd(6)}) = ${fmt(s(x))}`);
}

// ---- S5 raw math reference -------------------------------------------------

title("raw JavaScript Math reference — the mathematical definition boundary");
for (const [expr, v] of [
  ["Math.log(1)", Math.log(1)],
  ["Math.log(10)", Math.log(10)],
  ["Math.log(0)", Math.log(0)],
  ["Math.log(-0)", Math.log(-0)],
  ["Math.log(-1)", Math.log(-1)],
  ["Math.log10(0)", Math.log10(0)],
  ["Math.log10(-1)", Math.log10(-1)],
  ["Math.exp(-Infinity)", Math.exp(-Infinity)],
  ["reflected log at -10: -Math.log(-(-10))", -Math.log(-(-10))],
  ["reflected log10 at -1: -Math.log10(-(-1))", -Math.log10(-(-1))],
  ["reflected log10 at 0:  -Math.log10(-(0))", -Math.log10(-(0))],
  ["reflected log10 at +1: -Math.log10(-(1))", -Math.log10(-(1))]
]) console.log(`  ${expr.padEnd(50)} = ${fmt(v)}`);

// ---- S6 layered trace (transform -> normalize -> range interpolate) ---------

title("layered trace for [1,10]: where -Infinity becomes NaN in the pinned deps");
{
  // Mirrors src/continuous.js normalize() + bimap() with the installed
  // d3-interpolate@3.0.2 interpolateNumber (weighted form a*(1-t)+b*t).
  const normalize = (a, b) => (b -= (a = +a))
      ? x => (x - a) / b
      : (isNaN(b) ? () => NaN : () => 0.5);
  function forwardTrace(domainData, x) {
    const T = domainData.map(v => Math.log(v)); // scale's transform = transformLog
    const d0 = normalize(T[0], T[1]);            // bimap over transformed domain
    const r0 = interpolateNumber(0, 1);          // default numeric range [0,1]
    const L = Math.log(x);
    return {transform: L, normalized: d0(L), rangeOutput: r0(d0(L))};
  }
  function inverseTrace(y) {
    // invert builds bimap(scale.range=[0,1], domain.map(transform)=[log1,log10], interpolateNumber)
    const d0 = normalize(0, 1);
    const r0 = interpolateNumber(Math.log(1), Math.log(10));
    const L = r0(d0(y));
    return {pixelY: y, logSpace: L, untransform: Math.exp(L)};
  }
  const showTrace = t => `{transform:${fmt(t.transform)}, normalized:${fmt(t.normalized)}, rangeOutput:${fmt(t.rangeOutput)}}`;
  console.log(`  forward x=0    ${showTrace(forwardTrace([1, 10], 0))}`);
  console.log(`  forward x=-1   ${showTrace(forwardTrace([1, 10], -1))}`);
  const showInv = t => `{pixelY:${fmt(t.pixelY)}, logSpace:${fmt(t.logSpace)}, untransform:${fmt(t.untransform)}}`;
  console.log(`  inverse y=-Inf ${showInv(inverseTrace(-Infinity))}`);
  console.log(`  inverse y=+Inf ${showInv(inverseTrace(Infinity))}`);
  console.log("  contrast: classic form a+(b-a)*t at t=-Inf, a=0,b=1 =>", 0 + (1 - 0) * -Infinity);
  console.log("  pinned interpolateNumber weighted form at t=-Inf =>", interpolateNumber(0, 1)(-Infinity));
}

// ---- S7 sanctioned alternatives --------------------------------------------

title("scaleSymlog — the library's cross-zero construction");
{
  const s = scaleSymlog().domain([-10, 10]);
  for (const x of [-10, -1, 0, 1, 10, -Infinity, Infinity, NaN, null]) {
    console.log(`  symlog(${fmt(x).padEnd(9)}) = ${fmt(s(x))}`);
  }
  for (const y of [0, 0.5, 1, -0.5]) console.log(`  symlog.invert(${fmt(y).padEnd(5)}) = ${fmt(s.invert(y))}`);
  console.log(`  symlog ticks(10) = ${fmtList(s.ticks(10), 20)}`);
}

title("scaleDivergingLog — strictly-positive 3-anchor domain (sibling scale)");
{
  const s = scaleDivergingLog().range(["#d73027", "#ffffff", "#4575b4"]);
  console.log(`  default domain = ${fmtList(s.domain(), 5)}`);
  for (const x of [0.1, 1, 10, 0, -1, null, NaN]) {
    const r = safe(() => s(x));
    console.log(`  divergingLog.range3(${fmt(x).padEnd(5)}) = ${r.threw ? fmt(r.value) : q(r.value)}`);
  }
  const plain = scaleDivergingLog(); // default interpolator = identity, no color range
  for (const x of [0, -1, null]) {
    const r = safe(() => plain(x));
    console.log(`  divergingLog.defaultInterp(${fmt(x).padEnd(4)}) = ${r.threw ? fmt(r.value) : fmt(r.value)}`);
  }
  const sc = scaleDivergingLog().domain([0.1, 1, 10]).range(["#d73027", "#ffffff", "#4575b4"]).clamp(true);
  for (const x of [0, -1]) console.log(`  divergingLog clamped(${fmt(x)}) = ${q(safe(() => sc(x)).value)}`);
}

// ---- S8 validated caller patterns -----------------------------------------

title("caller patterns — guards that make the boundary explicit");
{
  // Pattern A: validate the DOMAIN before constructing a log scale.
  function assertLogDomain(domain) {
    if (!Array.isArray(domain) || domain.length < 2) throw new Error("domain must have >= 2 values");
    for (const d of domain) if (typeof d !== "number" || !Number.isFinite(d) || d === 0) {
      throw new Error(`scaleLog domain endpoint must be a finite non-zero number; got ${fmt(d)}`);
    }
    const firstSign = Math.sign(domain[0]);
    if (!domain.every(d => Math.sign(d) === firstSign)) {
      throw new Error("scaleLog domain cannot cross zero; use scaleSymlog for signed data");
    }
    return scaleLog().domain(domain);
  }
  for (const d of [[1, 10], [-10, -1], [0, 10], [-10, 10], [-10, 0]]) {
    const r = safe(() => assertLogDomain(d));
    console.log(`  assertLogDomain(${domLabel(d)}) => ${r.threw ? `REJECTED: ${r.value}` : `accepted, ticks=${r.value.ticks().length}`}`);
  }

  // Pattern B: classify DATA and route non-positive / missing values to unknown.
  const s = scaleLog().domain([1, 10]).unknown("N/A");
  const mapPoint = x => {
    if (x == null || Number.isNaN(+x)) return "N/A";
    if (!(+x > 0)) return "ZERO_OR_NEGATIVE"; // +x>0 is false for 0, -n, NaN
    return s(x);
  };
  const sample = [-10, -1, 0, 0.5, 1, 5, 10, 20, null, NaN, "7"];
  console.log("  safe mapping of sample series:");
  for (const x of sample) console.log(`    mapPoint(${fmt(x).padEnd(4)}) = ${fmt(mapPoint(x))}`);

  // Pattern C: cross-zero series uses symlog, which is finite at 0.
  const sym = scaleSymlog().domain([-10, 10]);
  const series = [-10, -1, 0, 1, 10];
  console.log(`  symlog mapping of cross-zero series ${fmtList(series)} => ${fmtList(series.map(sym), 8)}`);
  check("caller pattern B keeps zero/negative out of the log pipeline",
    mapPoint(0) === "ZERO_OR_NEGATIVE" && mapPoint(-1) === "ZERO_OR_NEGATIVE" && mapPoint(null) === "N/A" && Math.abs(mapPoint(5) - 0.69897) < 1e-6,
    `mapPoint(0)=${fmt(mapPoint(0))}, mapPoint(-1)=${fmt(mapPoint(-1))}, mapPoint(null)=${fmt(mapPoint(null))}, mapPoint(5)=${fmt(mapPoint(5))}`);
  check("caller pattern C symlog maps 0 to the midpoint 0.5", sym(0) === 0.5 && sym(-10) === 0 && sym(10) === 1,
    `sym(-10)=${fmt(sym(-10))}, sym(0)=${fmt(sym(0))}, sym(10)=${fmt(sym(10))}`);
}

// ---- S9 classification ledger ------------------------------------------------

title("classification ledger — math limit vs observed implementation behavior");
{
  const pos = log([1, 10]);
  const neg = log([-10, -1]);
  const cross = log([-10, 10]);
  const zeroEnd = log([0, 10]);
  const niceCross = scaleLog().domain([-10, 10]).nice();
  const degenerateDomains = [[0, 1], [1, 0], [0, -1], [-1, 0], [-1, 1], [0, 0]];
  const tickLengths = degenerateDomains.map(d => log(d).ticks().length);
  const sentinel = log([1, 10], {unknown: "NA"});

  check("MATH  log(negative) is NaN at the primitive level",
    Number.isNaN(Math.log(-1)) && Number.isNaN(pos(-1)),
    `Math.log(-1)=${fmt(Math.log(-1))}; scaleLog([1,10])(-1)=${fmt(pos(-1))}`);
  check("MATH  log(0) is the -Infinity limit at the primitive/transform level",
    Math.log(0) === -Infinity,
    `Math.log(0)=${fmt(Math.log(0))}; the scale transform is Math.log (src/log.js:7)`);
  check("MATH-EXTENSION  reflected signed-log maps a strictly-negative domain coherently",
    Math.abs(neg(-5) - Math.log10(2)) < 1e-9 && neg(-10) === 0 && neg(-1) === 1,
    `scaleLog([-10,-1])(-5)=${fmt(neg(-5))} vs log10(2)=${fmt(Math.log10(2))}; endpoints ${fmt(neg(-10))},${fmt(neg(-1))}`);
  check("OBSERVED  under pinned d3-interpolate 3.0.2 the zero input ends as NaN (not finite)",
    Number.isNaN(pos(0)),
    `scaleLog([1,10])(0)=${fmt(pos(0))}; layered trace S6 shows transform=-Inf -> normalize=-Inf -> weighted number interpolator=NaN`);
  check("IMPL  zero endpoint [0,10] poisons every finite forward mapping to NaN",
    [1, 5, 10].every(x => Number.isNaN(zeroEnd(x))),
    `scaleLog([0,10])(1)=${fmt(zeroEnd(1))}, (5)=${fmt(zeroEnd(5))}, (10)=${fmt(zeroEnd(10))}`);
  check("IMPL  cross-zero [-10,10] maps every probed value (incl. endpoints) to NaN",
    [-10, -1, 0, 1, 10].every(x => Number.isNaN(cross(x))),
    `forward: ${[-10, -1, 0, 1, 10].map(x => `${fmt(x)}=${fmt(cross(x))}`).join(", ")}`);
  check("IMPL  nice() on a cross-zero extent injects a NaN domain endpoint",
    Number.isNaN(niceCross.domain()[1]),
    `scaleLog().domain([-10,10]).nice().domain() = ${fmtList(niceCross.domain(), 4)}`);
  check("LOCKED-BY-TEST  all six zero-touch/cross domains return ticks()=[]",
    tickLengths.every(n => n === 0),
    `ticks lengths for ${degenerateDomains.map(domLabel).join(" / ")} = ${tickLengths.join(",")}; asserted in test/log-test.js:449-457`);
  check("CONTRACT  unknown() only handles nullish / NaN-coercible inputs",
    sentinel(null) === "NA" && sentinel(NaN) === "NA" && Number.isNaN(sentinel(-1)) && Number.isNaN(sentinel(0)),
    `unknown='NA': null->${fmt(sentinel(null))}, NaN->${fmt(sentinel(NaN))}, -1->${fmt(sentinel(-1))}, 0->${fmt(sentinel(0))}`);
  check("ROBUSTNESS  scaleDivergingLog with a 3-color range THROWS on a negative input",
    safe(() => scaleDivergingLog().range(["#a", "#b", "#c"])(-1)).threw === true,
    `scaleDivergingLog().range([3 colors])(-1) => ${fmt(safe(() => scaleDivergingLog().range(["#d73027", "#ffffff", "#4575b4"])(-1)).value)}`);
}

// ---- summary ---------------------------------------------------------------

const failed = ledger.filter(l => !l.ok);
console.log(`\n===== ledger summary: ${ledger.length - failed.length}/${ledger.length} confirmed =====`);
if (failed.length) {
  console.log("FAILED expectation(s):");
  for (const f of failed) console.log(`  - ${f.kind} :: ${f.evidence}`);
  process.exitCode = 1;
} else {
  console.log("All observed behaviors match the diagnosed boundary model.");
}
console.log("Done.");
