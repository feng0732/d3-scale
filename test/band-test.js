import assert from "node:assert";
import {it} from "vitest";
import {scaleBand} from "d3-scale";
import {assertInDelta} from "./asserts.js";

// Returns the pixel margins between the range ends and the outermost band edges,
// measured on the low and high coordinates irrespective of the range direction.
function bandMargins(s) {
  const [x, y] = s.range();
  const pos = s.domain().map(s);
  const lo = Math.min(x, y), hi = Math.max(x, y);
  return {
    low: Math.min(...pos) - lo,
    high: hi - Math.max(...pos) - s.bandwidth()
  };
}

// Asserts that bandwidth, category spacing and both margins are all drawn from
// the same layout and that together they consume exactly the whole range. With
// rounding, bandwidth is rounded independently, so the identity is expressed
// with bandwidth itself rather than step * (1 - paddingInner).
function assertLayoutBudget(s, delta = 1e-6) {
  const n = s.domain().length;
  if (!n) return;
  const span = Math.abs(s.range()[1] - s.range()[0]);
  const {low, high} = bandMargins(s);
  assertInDelta(s.bandwidth(), s.step() * (1 - s.paddingInner()), s.round() ? 0.5 : delta);
  assertInDelta(s.step() * (n - 1) + s.bandwidth() + low + high, span, delta);
}

it("scaleBand() has the expected defaults", () => {
  const s = scaleBand();
  assert.deepStrictEqual(s.domain(), []);
  assert.deepStrictEqual(s.range(), [0, 1]);
  assert.strictEqual(s.bandwidth(), 1);
  assert.strictEqual(s.step(), 1);
  assert.strictEqual(s.round(), false);
  assert.strictEqual(s.paddingInner(), 0);
  assert.strictEqual(s.paddingOuter(), 0);
  assert.strictEqual(s.align(), 0.5);
});

it("band(value) computes discrete bands in a continuous range", () => {
  const s = scaleBand([0, 960]);
  assert.strictEqual(s("foo"), undefined);
  s.domain(["foo", "bar"]);
  assert.strictEqual(s("foo"), 0);
  assert.strictEqual(s("bar"), 480);
  s.domain(["a", "b", "c"]).range([0, 120]);
  assert.deepStrictEqual(s.domain().map(s), [0, 40, 80]);
  assert.strictEqual(s.bandwidth(), 40);
  s.padding(0.2);
  assert.deepStrictEqual(s.domain().map(s), [7.5, 45, 82.5]);
  assert.strictEqual(s.bandwidth(), 30);
});

it("band(value) returns undefined for values outside the domain", () => {
  const s = scaleBand(["a", "b", "c"], [0, 1]);
  assert.strictEqual(s("d"), undefined);
  assert.strictEqual(s("e"), undefined);
  assert.strictEqual(s("f"), undefined);
});

it("band(value) does not implicitly add values to the domain", () => {
  const s = scaleBand(["a", "b", "c"], [0, 1]);
  s("d");
  s("e");
  assert.deepStrictEqual(s.domain(), ["a", "b", "c"]);
});

it("band.step() returns the distance between the starts of adjacent bands", () => {
  const s = scaleBand([0, 960]);
  assert.strictEqual(s.domain(["foo"]).step(), 960);
  assert.strictEqual(s.domain(["foo", "bar"]).step(), 480);
  assert.strictEqual(s.domain(["foo", "bar", "baz"]).step(), 320);
  s.padding(0.5);
  assert.strictEqual(s.domain(["foo"]).step(), 640);
  assert.strictEqual(s.domain(["foo", "bar"]).step(), 384);
});

it("band.bandwidth() returns the width of the band", () => {
  const s = scaleBand([0, 960]);
  assert.strictEqual(s.domain([]).bandwidth(), 960);
  assert.strictEqual(s.domain(["foo"]).bandwidth(), 960);
  assert.strictEqual(s.domain(["foo", "bar"]).bandwidth(), 480);
  assert.strictEqual(s.domain(["foo", "bar", "baz"]).bandwidth(), 320);
  s.padding(0.5);
  assert.strictEqual(s.domain([]).bandwidth(), 480);
  assert.strictEqual(s.domain(["foo"]).bandwidth(), 320);
  assert.strictEqual(s.domain(["foo", "bar"]).bandwidth(), 192);
});

it("band.domain([]) computes reasonable band and step values", () => {
  const s = scaleBand([0, 960]).domain([]);
  assert.strictEqual(s.step(), 960);
  assert.strictEqual(s.bandwidth(), 960);
  s.padding(0.5);
  assert.strictEqual(s.step(), 960);
  assert.strictEqual(s.bandwidth(), 480);
  s.padding(1);
  assert.strictEqual(s.step(), 960);
  assert.strictEqual(s.bandwidth(), 0);
});

it("band.domain([value]) computes a reasonable singleton band, even with padding", () => {
  const s = scaleBand([0, 960]).domain(["foo"]);
  assert.strictEqual(s("foo"), 0);
  assert.strictEqual(s.step(), 960);
  assert.strictEqual(s.bandwidth(), 960);
  s.padding(0.5);
  assert.strictEqual(s("foo"), 320);
  assert.strictEqual(s.step(), 640);
  assert.strictEqual(s.bandwidth(), 320);
  s.padding(1);
  assert.strictEqual(s("foo"), 480);
  assert.strictEqual(s.step(), 480);
  assert.strictEqual(s.bandwidth(), 0);
});

it("band.domain(values) recomputes the bands", () => {
  const s = scaleBand().domain(["a", "b", "c"]).rangeRound([0, 100]);
  assert.deepStrictEqual(s.domain().map(s), [1, 34, 67]);
  assert.strictEqual(s.bandwidth(), 33);
  s.domain(["a", "b", "c", "d"]);
  assert.deepStrictEqual(s.domain().map(s), [0, 25, 50, 75]);
  assert.strictEqual(s.bandwidth(), 25);
});

it("band.domain(domain) accepts an iterable", () => {
  assert.deepStrictEqual(scaleBand().domain(new Set(["a", "b", "c"])).domain(), ["a", "b", "c"]);
});

it("band.domain(values) makes a copy of the specified domain values", () => {
  const domain = ["red", "green"];
  const s = scaleBand().domain(domain);
  domain.push("blue");
  assert.deepStrictEqual(s.domain(), ["red", "green"]);
});

it("band.domain() returns a copy of the domain", () => {
  const s = scaleBand().domain(["red", "green"]);
  const domain = s.domain();
  assert.deepStrictEqual(domain, ["red", "green"]);
  domain.push("blue");
  assert.deepStrictEqual(s.domain(), ["red", "green"]);
});

it("band.range(values) can be descending", () => {
  const s = scaleBand().domain(["a", "b", "c"]).range([120, 0]);
  assert.deepStrictEqual(s.domain().map(s), [80, 40, 0]);
  assert.strictEqual(s.bandwidth(), 40);
  s.padding(0.2);
  assert.deepStrictEqual(s.domain().map(s), [82.5, 45, 7.5]);
  assert.strictEqual(s.bandwidth(), 30);
});

it("band.range(values) makes a copy of the specified range values", () => {
  const range = [1, 2];
  const s = scaleBand().range(range);
  range.push("blue");
  assert.deepStrictEqual(s.range(), [1, 2]);
});

it("band.range() returns a copy of the range", () => {
  const s = scaleBand().range([1, 2]);
  const range = s.range();
  assert.deepStrictEqual(range, [1, 2]);
  range.push("blue");
  assert.deepStrictEqual(s.range(), [1, 2]);
});

it("band.range(values) accepts an iterable", () => {
  const s = scaleBand().range(new Set([1, 2]));
  assert.deepStrictEqual(s.range(), [1, 2]);
});

it("band.rangeRound(values) accepts an iterable", () => {
  const s = scaleBand().rangeRound(new Set([1, 2]));
  assert.deepStrictEqual(s.range(), [1, 2]);
});

it("band.range(values) coerces values to numbers", () => {
  const s = scaleBand().range(["1.0", "2.0"]);
  assert.deepStrictEqual(s.range(), [1, 2]);
});

it("band.rangeRound(values) coerces values to numbers", () => {
  const s = scaleBand().rangeRound(["1.0", "2.0"]);
  assert.deepStrictEqual(s.range(), [1, 2]);
});

it("band.paddingInner(p) specifies the inner padding p", () => {
  const s = scaleBand().domain(["a", "b", "c"]).range([120, 0]).paddingInner(0.1).round(true);
  assert.deepStrictEqual(s.domain().map(s), [83, 42, 1]);
  assert.strictEqual(s.bandwidth(), 37);
  s.paddingInner(0.2);
  assert.deepStrictEqual(s.domain().map(s), [85, 43, 1]);
  assert.strictEqual(s.bandwidth(), 34);
});

it("band.paddingInner(p) coerces p to a number <= 1", () => {
  const s = scaleBand();
  assert.strictEqual(s.paddingInner("1.0").paddingInner(), 1);
  assert.strictEqual(s.paddingInner("-1.0").paddingInner(), -1);
  assert.strictEqual(s.paddingInner("2.0").paddingInner(), 1);
  assert(Number.isNaN(s.paddingInner(NaN).paddingInner()));
});

it("band.paddingOuter(p) specifies the outer padding p", () => {
  const s = scaleBand().domain(["a", "b", "c"]).range([120, 0]).paddingInner(0.2).paddingOuter(0.1);
  assert.deepStrictEqual(s.domain().map(s), [84, 44, 4]);
  assert.strictEqual(s.bandwidth(), 32);
  s.paddingOuter(1);
  assert.deepStrictEqual(s.domain().map(s), [75, 50, 25]);
  assert.strictEqual(s.bandwidth(), 20);
});

it("band.paddingOuter(p) coerces p to a number", () => {
  const s = scaleBand();
  assert.strictEqual(s.paddingOuter("1.0").paddingOuter(), 1);
  assert.strictEqual(s.paddingOuter("-1.0").paddingOuter(), -1);
  assert.strictEqual(s.paddingOuter("2.0").paddingOuter(), 2);
  assert(Number.isNaN(s.paddingOuter(NaN).paddingOuter()));
});

it("band.rangeRound(values) is an alias for band.range(values).round(true)", () => {
  const s = scaleBand().domain(["a", "b", "c"]).rangeRound([0, 100]);
  assert.deepStrictEqual(s.range(), [0, 100]);
  assert.strictEqual(s.round(), true);
});

it("band.round(true) computes discrete rounded bands in a continuous range", () => {
  const s = scaleBand().domain(["a", "b", "c"]).range([0, 100]).round(true);
  assert.deepStrictEqual(s.domain().map(s), [1, 34, 67]);
  assert.strictEqual(s.bandwidth(), 33);
  s.padding(0.2);
  assert.deepStrictEqual(s.domain().map(s), [7, 38, 69]);
  assert.strictEqual(s.bandwidth(), 25);
});

it("band.copy() copies all fields", () => {
  const s1 = scaleBand().domain(["red", "green"]).range([1, 2]).round(true).paddingInner(0.1).paddingOuter(0.2);
  const s2 = s1.copy();
  assert.deepStrictEqual(s2.domain(), s1.domain());
  assert.deepStrictEqual(s2.range(), s1.range());
  assert.strictEqual(s2.round(), s1.round());
  assert.strictEqual(s2.paddingInner(), s1.paddingInner());
  assert.strictEqual(s2.paddingOuter(), s1.paddingOuter());
});

it("band.copy() isolates changes to the domain", () => {
  const s1 = scaleBand().domain(["foo", "bar"]).range([0, 2]);
  const s2 = s1.copy();
  s1.domain(["red", "blue"]);
  assert.deepStrictEqual(s2.domain(), ["foo", "bar"]);
  assert.deepStrictEqual(s1.domain().map(s1), [0, 1]);
  assert.deepStrictEqual(s2.domain().map(s2), [0, 1]);
  s2.domain(["red", "blue"]);
  assert.deepStrictEqual(s1.domain(), ["red", "blue"]);
  assert.deepStrictEqual(s1.domain().map(s1), [0, 1]);
  assert.deepStrictEqual(s2.domain().map(s2), [0, 1]);
});

it("band.copy() isolates changes to the range", () => {
  const s1 = scaleBand().domain(["foo", "bar"]).range([0, 2]);
  const s2 = s1.copy();
  s1.range([3, 5]);
  assert.deepStrictEqual(s2.range(), [0, 2]);
  assert.deepStrictEqual(s1.domain().map(s1), [3, 4]);
  assert.deepStrictEqual(s2.domain().map(s2), [0, 1]);
  s2.range([5, 7]);
  assert.deepStrictEqual(s1.range(), [3, 5]);
  assert.deepStrictEqual(s1.domain().map(s1), [3, 4]);
  assert.deepStrictEqual(s2.domain().map(s2), [5, 6]);
});

it("band.align(a) splits the leftover pixels across both ends without touching the step", () => {
  const s = scaleBand().domain(["a", "b", "c", "d"]).range([0, 420]).padding(0.2);
  assert.deepStrictEqual(s.domain().map(s), [20, 120, 220, 320]);
  assert.strictEqual(s.step(), 100);
  assert.strictEqual(s.bandwidth(), 80);
  assert.deepStrictEqual(bandMargins(s), {low: 20, high: 20});
  s.align(0);
  assert.deepStrictEqual(s.domain().map(s), [0, 100, 200, 300]);
  assert.deepStrictEqual(bandMargins(s), {low: 0, high: 40});
  s.align(1);
  assert.deepStrictEqual(s.domain().map(s), [40, 140, 240, 340]);
  assert.deepStrictEqual(bandMargins(s), {low: 40, high: 0});
  // align changes only where the block sits, never its internal geometry.
  assert.strictEqual(s.step(), 100);
  assert.strictEqual(s.bandwidth(), 80);
  s.align(0.5);
  assert.deepStrictEqual(s.domain().map(s), [20, 120, 220, 320]);
});

it("band.align(a) splits leftover pixels left-to-right by a, not symmetrically", () => {
  // The leftover (span - step * (n - paddingInner)) is 80 pixels here. align(0)
  // puts all of it at the high end, align(1) all of it at the low end; a
  // symmetric or clamped split cannot produce either margin.
  const s = scaleBand().domain(["a", "b", "c"]).range([0, 360]).paddingInner(0.2).paddingOuter(0.4).align(0.5);
  const {low, high} = bandMargins(s);
  assertInDelta(s.step(), 100);
  assertInDelta(s.bandwidth(), 80);
  assertInDelta(low, 40);
  assertInDelta(high, 40);
  assertInDelta(low + high, 80);
  s.align(0);
  assertInDelta(bandMargins(s).low, 0);
  assertInDelta(bandMargins(s).high, 80);
  assert.deepStrictEqual(s.domain().map(s).map(Math.round), [0, 100, 200]);
  s.align(1);
  assertInDelta(bandMargins(s).low, 80);
  assertInDelta(bandMargins(s).high, 0);
  assert.deepStrictEqual(s.domain().map(s).map(Math.round), [80, 180, 280]);
});

it("band.align(a) keeps inner and outer padding distinct", () => {
  // Symmetric inner/outer padding can hide a swapped term, so use asymmetric
  // padding: the gap between bands is paddingInner * step and the end margin is
  // align * leftover, and neither may borrow from the other.
  const s1 = scaleBand().domain(["a", "b", "c", "d"]).range([0, 380]).paddingInner(0.25).paddingOuter(0.5);
  assert.deepStrictEqual(s1.domain().map(s1), [40, 120, 200, 280]);
  assert.strictEqual(s1.bandwidth(), 60);
  assert.strictEqual(s1.step(), 80);
  assert.strictEqual(s1.step() - s1.bandwidth(), 20); // inner gap = paddingInner * step
  assert.deepStrictEqual(bandMargins(s1), {low: 40, high: 40});
  const s2 = scaleBand().domain(["a", "b", "c", "d"]).range([0, 380]).paddingInner(0.5).paddingOuter(0.25);
  assert.deepStrictEqual(s2.domain().map(s2), [23.75, 118.75, 213.75, 308.75]);
  assert.strictEqual(s2.step(), 95);
  assert.strictEqual(s2.bandwidth(), 47.5);
  assert.strictEqual(s2.step() - s2.bandwidth(), 47.5);
  assertInDelta(bandMargins(s2).low, 23.75);
  // With equal p for both, the end margin is p * step, not p * bandwidth.
  const s3 = scaleBand().domain(["a", "b", "c"]).range([0, 350]).padding(0.5);
  assert.strictEqual(s3.step(), 100);
  assert.strictEqual(s3.bandwidth(), 50);
  assert.deepStrictEqual(bandMargins(s3), {low: 50, high: 50});
  assert.deepStrictEqual(s3.domain().map(s3), [50, 150, 250]);
});

it("band.rangeRound(values) spends the rounded leftover according to align", () => {
  const s = scaleBand().domain(["a", "b", "c", "d"]).range([0, 200]).paddingInner(0.25).paddingOuter(0.3).round(true);
  assert.deepStrictEqual(s.domain().map(s), [16, 61, 106, 151]);
  assert.strictEqual(s.step(), 45);
  assert.strictEqual(s.bandwidth(), 34);
  // The unrounded leftover is 31.25; align(0.5) puts 15.625 on each side, and
  // the start is rounded up to 16, leaving 15 on the high side.
  assert.deepStrictEqual(bandMargins(s), {low: 16, high: 15});
  s.align(0);
  assert.deepStrictEqual(s.domain().map(s), [0, 45, 90, 135]);
  assert.deepStrictEqual(bandMargins(s), {low: 0, high: 31});
  s.align(1);
  assert.deepStrictEqual(s.domain().map(s), [31, 76, 121, 166]);
  assert.deepStrictEqual(bandMargins(s), {low: 31, high: 0});
  // Using the raw 45.977 step to place the block would give starts of 28 and 14
  // for align(1) and align(0.5); the floored step gives 31 and 16.
  assert.strictEqual(s("a"), 31);
  s.align(0.5);
  assert.deepStrictEqual(s.domain().map(s), [16, 61, 106, 151]);
  assert.strictEqual(s.step(), 45);
  assert.strictEqual(s.bandwidth(), 34);
});

it("band.rangeRound(values) floors the step before computing the start", () => {
  // Raw step is 125 / 4.6 = 27.17; flooring it to 27 leaves a leftover of
  // 19.2. Placing the block with the raw step would give 21 for align(1) and
  // 11 for align(0.5), not the 20 and 10 that the floored step shares with the
  // rounded start and bandwidth.
  const s = scaleBand().domain(["a", "b", "c", "d"]).range([0, 120]).paddingInner(0.3).paddingOuter(0.3).round(true);
  assert.strictEqual(s.step(), 27);
  assert.strictEqual(s.bandwidth(), 19);
  assert.deepStrictEqual(s.domain().map(s), [10, 37, 64, 91]);
  assert.deepStrictEqual(bandMargins(s), {low: 10, high: 10});
  s.align(0);
  assert.deepStrictEqual(s.domain().map(s), [0, 27, 54, 81]);
  assert.deepStrictEqual(bandMargins(s), {low: 0, high: 20});
  s.align(1);
  assert.deepStrictEqual(s.domain().map(s), [20, 47, 74, 101]);
  assert.deepStrictEqual(bandMargins(s), {low: 20, high: 0});
});

it("band.rangeRound(values) rounds bandwidth from the floored step", () => {
  // The raw step is 203 / 2.68 = 75.74, floored to 75; the unrounded bandwidth
  // is 75 * 0.68 = 51 exactly. Deriving bandwidth from the raw step instead
  // would give 51.52, which rounds to 52, and flooring it would give 50.
  const s = scaleBand().domain(["a", "b", "c"]).range([0, 203]).paddingInner(0.32).round(true);
  assert.strictEqual(s.step(), 75);
  assert.strictEqual(s.bandwidth(), 51);
  assert.deepStrictEqual(s.domain().map(s), [1, 76, 151]);
  assert.deepStrictEqual(bandMargins(s), {low: 1, high: 1});
  s.align(1);
  assert.deepStrictEqual(s.domain().map(s), [2, 77, 152]);
  assert.deepStrictEqual(bandMargins(s), {low: 2, high: 0});
});

it("band.rangeRound(values) reverses integer bands while keeping category positions", () => {
  const asc = scaleBand().domain(["a", "b", "c", "d"]).range([0, 400]).paddingInner(0.25).paddingOuter(0.2).round(true);
  const desc = scaleBand().domain(["a", "b", "c", "d"]).range([400, 0]).paddingInner(0.25).paddingOuter(0.2).round(true);
  for (const align of [0, 0.5, 1]) {
    asc.align(align);
    desc.align(align);
    assert.deepStrictEqual(desc.domain(), asc.domain());
    assert.strictEqual(desc.bandwidth(), asc.bandwidth());
    assert.strictEqual(desc.step(), asc.step());
    assert.deepStrictEqual(bandMargins(desc), bandMargins(asc));
  }
  asc.align(0.5);
  desc.align(0.5);
  assert.deepStrictEqual(asc.domain().map(asc), [20, 116, 212, 308]);
  assert.deepStrictEqual(desc.domain().map(desc), [308, 212, 116, 20]);
  assert.strictEqual(asc.bandwidth(), 72);
  assert.strictEqual(asc.step(), 96);
  assert.deepStrictEqual(bandMargins(asc), {low: 20, high: 20});
  assert.deepStrictEqual(bandMargins(desc), {low: 20, high: 20});
});

it("band.range(values) reverses coordinates instead of reflecting them", () => {
  // d3 reverses the coordinate list, so with align(0) the block hugs r0 = 425
  // and reversing puts category a at 300, not at the reflected 125. A mirror
  // would differ whenever the block is off-centre, and would also reverse the
  // order of the margins.
  const asc = scaleBand().domain(["a", "b", "c", "d"]).range([0, 425]).paddingInner(0.25).paddingOuter(0.25);
  const desc = scaleBand().domain(["a", "b", "c", "d"]).range([425, 0]).paddingInner(0.25).paddingOuter(0.25);
  for (const align of [0, 0.5, 1]) {
    asc.align(align);
    desc.align(align);
    const before = asc.domain().map(asc);
    const after = desc.domain().map(desc);
    assert.deepStrictEqual(desc.domain(), asc.domain());
    assert.deepStrictEqual(after, before.slice().reverse());
    assert.strictEqual(desc.bandwidth(), asc.bandwidth());
    assert.strictEqual(desc.step(), asc.step());
    assert.deepStrictEqual(bandMargins(desc), bandMargins(asc));
  }
  asc.align(0);
  desc.align(0);
  assert.deepStrictEqual(asc.domain().map(asc), [0, 100, 200, 300]);
  assert.deepStrictEqual(desc.domain().map(desc), [300, 200, 100, 0]);
  assert.strictEqual(desc("a"), 300);
  assert.strictEqual(desc("d"), 0);
  assert.deepStrictEqual(bandMargins(asc), {low: 0, high: 50});
  assert.deepStrictEqual(bandMargins(desc), {low: 0, high: 50});
  asc.align(0.5);
  desc.align(0.5);
  assert.deepStrictEqual(asc.domain().map(asc), [25, 125, 225, 325]);
  assert.deepStrictEqual(desc.domain().map(desc), [325, 225, 125, 25]);
  assert.strictEqual(desc.bandwidth(), 75);
});

it("band(value) keeps business category identity after the range is reversed", () => {
  const s = scaleBand().domain(["red", "green", "blue"]).range([0, 350]).padding(0.5);
  assert.deepStrictEqual(s.domain(), ["red", "green", "blue"]);
  assert.strictEqual(s("red"), 50);
  assert.strictEqual(s("blue"), 250);
  s.range([350, 0]);
  assert.deepStrictEqual(s.domain(), ["red", "green", "blue"]);
  // The first domain category stays adjacent to the start edge (r0 = 350); the
  // order of categories along the coordinate axis flips, but membership does not.
  assert.strictEqual(s("red"), 250);
  assert.strictEqual(s("green"), 150);
  assert.strictEqual(s("blue"), 50);
  assert(s("red") > s("green") && s("green") > s("blue"));
  assert.strictEqual(s.bandwidth(), 50);
  assert.strictEqual(s.step(), 100);
});

it("band.re-range reallocates bandwidth and step for the new span", () => {
  const s = scaleBand().domain(["a", "b", "c"]).range([0, 425]).paddingInner(0.25).paddingOuter(0.25).round(true);
  assert.deepStrictEqual(s.domain().map(s), [34, 164, 294]);
  assert.strictEqual(s.step(), 130);
  assert.strictEqual(s.bandwidth(), 98);
  assertLayoutBudget(s);
  s.range([0, 600]);
  assert.deepStrictEqual(s.domain().map(s), [47, 231, 415]);
  assert.strictEqual(s.step(), 184);
  assert.strictEqual(s.bandwidth(), 138);
  assertLayoutBudget(s);
  // Growing the span must move every category, not just the last one.
  assert.notStrictEqual(s("a"), 34);
  assert.notStrictEqual(s("b"), 164);
});

it("band.domain(values) reallocates bandwidth and step when categories change", () => {
  const s = scaleBand().domain(["a", "b", "c"]).range([0, 425]).paddingInner(0.25).paddingOuter(0.25).round(true);
  assert.deepStrictEqual(s.domain().map(s), [34, 164, 294]);
  s.domain(["a", "b", "c", "d"]);
  assert.deepStrictEqual(s.domain().map(s), [25, 125, 225, 325]);
  assert.strictEqual(s.step(), 100);
  assert.strictEqual(s.bandwidth(), 75);
  assertLayoutBudget(s);
  s.domain(["a", "b"]);
  assert.deepStrictEqual(s.domain().map(s), [48, 236]);
  assert.strictEqual(s.step(), 188);
  assert.strictEqual(s.bandwidth(), 141);
  assertLayoutBudget(s);
  // Returning to the original domain restores the original encoding exactly.
  s.domain(["a", "b", "c"]);
  assert.deepStrictEqual(s.domain().map(s), [34, 164, 294]);
  assert.strictEqual(s.step(), 130);
  assert.strictEqual(s.bandwidth(), 98);
});

it("band resize and category changes together use one shared layout", () => {
  const s = scaleBand().domain(["a", "b", "c"]).range([0, 425]).paddingInner(0.25).paddingOuter(0.25).round(true);
  assert.deepStrictEqual(s.domain().map(s), [34, 164, 294]);
  s.range([0, 600]).domain(["a", "b", "c", "d", "e"]);
  assert.deepStrictEqual(s.domain().map(s), [29, 143, 257, 371, 485]);
  assert.strictEqual(s.step(), 114);
  assert.strictEqual(s.bandwidth(), 86);
  assert.deepStrictEqual(bandMargins(s), {low: 29, high: 29});
  assertLayoutBudget(s);
  s.range([0, 425]).domain(["a", "b", "c", "d"]);
  // Five categories at 600 and four at 425 must not share stale geometry.
  assert.deepStrictEqual(s.domain().map(s), [25, 125, 225, 325]);
  assert.strictEqual(s.step(), 100);
  assert.strictEqual(s.bandwidth(), 75);
});

it("band.layout for a singleton splits the leftover between both ends", () => {
  // With one category the step uses max(1, ...), so the leftover is 32 here,
  // larger than nothing but smaller than a band width; it must still be split
  // by align around the single band.
  for (const align of [0, 0.5, 1]) {
    const s = scaleBand().domain(["a"]).range([0, 80]).paddingInner(0.25).paddingOuter(0.25).round(true).align(align);
    assert.strictEqual(s.step(), 64);
    assert.strictEqual(s.bandwidth(), 48);
    assert.deepStrictEqual(s.domain().map(s), [32 * align]);
  }
});

it("band.layout for an empty domain keeps a whole-range step", () => {
  const s = scaleBand().domain([]).range([0, 320]).paddingInner(0.25).round(true);
  assert.strictEqual(s.step(), 320);
  assert.strictEqual(s.bandwidth(), 240);
  assert.deepStrictEqual(s.domain(), []);
});

it("band.copy() changes its own layout without perturbing the original encoding", () => {
  const s1 = scaleBand().domain(["a", "b", "c"]).range([0, 300]).paddingInner(0.25).paddingOuter(0.25).align(0.5).round(true);
  assert.deepStrictEqual(s1.domain().map(s1), [24, 116, 208]);
  assert.strictEqual(s1.step(), 92);
  assert.strictEqual(s1.bandwidth(), 69);
  const s2 = s1.copy();
  assert.deepStrictEqual(s2.domain().map(s2), s1.domain().map(s1));
  assert.strictEqual(s2.align(), s1.align());
  assert.strictEqual(s2.round(), s1.round());
  s2.align(0).domain(["a", "b"]).range([0, 500]).paddingInner(0.1).paddingOuter(0.1);
  assert.deepStrictEqual(s2.domain().map(s2), [0, 238]);
  assert.strictEqual(s2.step(), 238);
  assert.strictEqual(s2.bandwidth(), 214);
  assert.deepStrictEqual(s1.domain(), ["a", "b", "c"]);
  assert.deepStrictEqual(s1.range(), [0, 300]);
  assert.strictEqual(s1.align(), 0.5);
  assert.strictEqual(s1.paddingInner(), 0.25);
  assert.strictEqual(s1.paddingOuter(), 0.25);
  assert.deepStrictEqual(s1.domain().map(s1), [24, 116, 208]);
  assert.strictEqual(s1.step(), 92);
  assert.strictEqual(s1.bandwidth(), 69);
});

it("band.copy() of a reversed scale keeps the original reversed encoding", () => {
  const s1 = scaleBand().domain(["a", "b", "c", "d"]).range([400, 0]).paddingInner(0.25).paddingOuter(0.2).round(true).align(0.5);
  assert.deepStrictEqual(s1.domain().map(s1), [308, 212, 116, 20]);
  const s2 = s1.copy();
  assert.deepStrictEqual(s2.domain(), s1.domain());
  assert.deepStrictEqual(s2.range(), [400, 0]);
  assert.deepStrictEqual(s2.domain().map(s2), s1.domain().map(s1));
  s2.range([0, 400]).align(1).domain(["a", "b", "c"]);
  assert.deepStrictEqual(s2.domain().map(s2), [54, 180, 306]);
  assert.deepStrictEqual(s1.domain().map(s1), [308, 212, 116, 20]);
  assert.deepStrictEqual(s1.range(), [400, 0]);
  assert.strictEqual(s1.align(), 0.5);
  assert.deepStrictEqual(s1.domain(), ["a", "b", "c", "d"]);
});
