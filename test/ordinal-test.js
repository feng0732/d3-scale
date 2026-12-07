import assert from "node:assert";
import {it} from "vitest";
import {scaleImplicit, scaleOrdinal} from "d3-scale";

it("scaleOrdinal() has the expected defaults", () => {
  const s = scaleOrdinal();
  assert.deepStrictEqual(s.domain(), []);
  assert.deepStrictEqual(s.range(), []);
  assert.strictEqual(s(0), undefined);
  assert.strictEqual(s.unknown(), scaleImplicit);
  assert.deepStrictEqual(s.domain(), [0]);
});

it("ordinal(x) maps a unique name x in the domain to the corresponding value y in the range", () => {
  const s = scaleOrdinal().domain([0, 1]).range(["foo", "bar"]).unknown(undefined);
  assert.strictEqual(s(0), "foo");
  assert.strictEqual(s(1), "bar");
  s.range(["a", "b", "c"]);
  assert.strictEqual(s(0), "a");
  assert.strictEqual(s("0"), undefined);
  assert.strictEqual(s([0]), undefined);
  assert.strictEqual(s(1), "b");
  assert.strictEqual(s(new Number(1)), "b");
  assert.strictEqual(s(2), undefined);
});

it("ordinal(x) implicitly extends the domain when a range is explicitly specified", () => {
  const s = scaleOrdinal().range(["foo", "bar"]);
  assert.deepStrictEqual(s.domain(), []);
  assert.strictEqual(s(0), "foo");
  assert.deepStrictEqual(s.domain(), [0]);
  assert.strictEqual(s(1), "bar");
  assert.deepStrictEqual(s.domain(), [0, 1]);
  assert.strictEqual(s(0), "foo");
  assert.deepStrictEqual(s.domain(), [0, 1]);
});

it("ordinal.domain(x) makes a copy of the domain", () => {
  const domain = ["red", "green"];
  const s = scaleOrdinal().domain(domain);
  domain.push("blue");
  assert.deepStrictEqual(s.domain(), ["red", "green"]);
});

it("ordinal.domain() returns a copy of the domain", () => {
  const s = scaleOrdinal().domain(["red", "green"]);
  const domain = s.domain();
  s("blue");
  assert.deepStrictEqual(domain, ["red", "green"]);
});

it("ordinal.domain() accepts an iterable", () => {
  const s = scaleOrdinal().domain(new Set(["red", "green"]));
  assert.deepStrictEqual(s.domain(), ["red", "green"]);
});

it("ordinal.domain() replaces previous domain values", () => {
  const s = scaleOrdinal().range(["foo", "bar"]);
  assert.strictEqual(s(1), "foo");
  assert.strictEqual(s(0), "bar");
  assert.deepStrictEqual(s.domain(), [1, 0]);
  s.domain(["0", "1"]);
  assert.strictEqual(s("0"), "foo"); // it changed!
  assert.strictEqual(s("1"), "bar");
  assert.deepStrictEqual(s.domain(), ["0", "1"]);
});

it("ordinal.domain() uniqueness is based on primitive coercion", () => {
  const s = scaleOrdinal().domain(["foo"]).range([42, 43, 44]);
  assert.strictEqual(s(new String("foo")), 42);
  assert.strictEqual(s({valueOf: function() { return "foo"; }}), 42);
  assert.strictEqual(s({valueOf: function() { return "bar"; }}), 43);
});

it("ordinal.domain() does not coerce domain values to strings", () => {
  const s = scaleOrdinal().domain([0, 1]);
  assert.deepStrictEqual(s.domain(), [0, 1]);
  assert.strictEqual(typeof s.domain()[0], "number");
  assert.strictEqual(typeof s.domain()[1], "number");
});

it("ordinal.domain() does not barf on object built-ins", () => {
  const s = scaleOrdinal().domain(["__proto__", "hasOwnProperty"]).range([42, 43]);
  assert.strictEqual(s("__proto__"), 42);
  assert.strictEqual(s("hasOwnProperty"), 43);
  assert.deepStrictEqual(s.domain(), ["__proto__", "hasOwnProperty"]);
});

it("ordinal() accepts dates", () => {
  const s = scaleOrdinal();
  s(new Date(1970, 2, 1));
  s(new Date(2001, 4, 13));
  s(new Date(1970, 2, 1));
  s(new Date(2001, 4, 13));
  assert.deepStrictEqual(s.domain(), [new Date(1970, 2, 1), new Date(2001, 4, 13)]);
});

it("ordinal.domain() accepts dates", () => {
  const s = scaleOrdinal().domain([
    new Date(1970, 2, 1),
    new Date(2001, 4, 13),
    new Date(1970, 2, 1),
    new Date(2001, 4, 13)
  ]);
  s(new Date(1970, 2, 1));
  s(new Date(1999, 11, 31));
  assert.deepStrictEqual(s.domain(), [new Date(1970, 2, 1), new Date(2001, 4, 13), new Date(1999, 11, 31)]);
});

it("ordinal.domain() does not barf on object built-ins", () => {
  const s = scaleOrdinal().domain(["__proto__", "hasOwnProperty"]).range([42, 43]);
  assert.strictEqual(s("__proto__"), 42);
  assert.strictEqual(s("hasOwnProperty"), 43);
  assert.deepStrictEqual(s.domain(), ["__proto__", "hasOwnProperty"]);
});

it("ordinal.domain() is ordered by appearance", () => {
  const s = scaleOrdinal();
  s("foo");
  s("bar");
  s("baz");
  assert.deepStrictEqual(s.domain(), ["foo", "bar", "baz"]);
  s.domain(["baz", "bar"]);
  s("foo");
  assert.deepStrictEqual(s.domain(), ["baz", "bar", "foo"]);
  s.domain(["baz", "foo"]);
  assert.deepStrictEqual(s.domain(), ["baz", "foo"]);
  s.domain([]);
  s("foo");
  s("bar");
  assert.deepStrictEqual(s.domain(), ["foo", "bar"]);
});

it("ordinal.range(x) makes a copy of the range", () => {
  const range = ["red", "green"];
  const s = scaleOrdinal().range(range);
  range.push("blue");
  assert.deepStrictEqual(s.range(), ["red", "green"]);
});

it("ordinal.range() accepts an iterable", () => {
  const s = scaleOrdinal().range(new Set(["red", "green"]));
  assert.deepStrictEqual(s.range(), ["red", "green"]);
});

it("ordinal.range() returns a copy of the range", () => {
  const s = scaleOrdinal().range(["red", "green"]);
  const range = s.range();
  assert.deepStrictEqual(range, ["red", "green"]);
  range.push("blue");
  assert.deepStrictEqual(s.range(), ["red", "green"]);
});

it("ordinal.range(values) does not discard implicit domain associations", () => {
  const s = scaleOrdinal();
  assert.strictEqual(s(0), undefined);
  assert.strictEqual(s(1), undefined);
  s.range(["foo", "bar"]);
  assert.strictEqual(s(1), "bar");
  assert.strictEqual(s(0), "foo");
});

it("ordinal(value) recycles values when exhausted", () => {
  const s = scaleOrdinal().range(["a", "b", "c"]);
  assert.strictEqual(s(0), "a");
  assert.strictEqual(s(1), "b");
  assert.strictEqual(s(2), "c");
  assert.strictEqual(s(3), "a");
  assert.strictEqual(s(4), "b");
  assert.strictEqual(s(5), "c");
  assert.strictEqual(s(2), "c");
  assert.strictEqual(s(1), "b");
  assert.strictEqual(s(0), "a");
});

it("ordinal.unknown(x) sets the output value for unknown inputs", () => {
  const s = scaleOrdinal().domain(["foo", "bar"]).unknown("gray").range(["red", "blue"]);
  assert.strictEqual(s("foo"), "red");
  assert.strictEqual(s("bar"), "blue");
  assert.strictEqual(s("baz"), "gray");
  assert.strictEqual(s("quux"), "gray");
});

it("ordinal.unknown(x) prevents implicit domain extension if x is not implicit", () => {
  const s = scaleOrdinal().domain(["foo", "bar"]).unknown(undefined).range(["red", "blue"]);
  assert.strictEqual(s("baz"), undefined);
  assert.deepStrictEqual(s.domain(), ["foo", "bar"]);
});

it("ordinal.copy() copies all fields", () => {
  const s1 = scaleOrdinal().domain([1, 2]).range(["red", "green"]).unknown("gray");
  const s2 = s1.copy();
  assert.deepStrictEqual(s2.domain(), s1.domain());
  assert.deepStrictEqual(s2.range(), s1.range());
  assert.deepStrictEqual(s2.unknown(), s1.unknown());
});

it("ordinal.copy() changes to the domain are isolated", () => {
  const s1 = scaleOrdinal().range(["foo", "bar"]);
  const s2 = s1.copy();
  s1.domain([1, 2]);
  assert.deepStrictEqual(s2.domain(), []);
  assert.strictEqual(s1(1), "foo");
  assert.strictEqual(s2(1), "foo");
  s2.domain([2, 3]);
  assert.strictEqual(s1(2), "bar");
  assert.strictEqual(s2(2), "foo");
  assert.deepStrictEqual(s1.domain(), [1, 2]);
  assert.deepStrictEqual(s2.domain(), [2, 3]);
});

it("ordinal.copy() changes to the range are isolated", () => {
  const s1 = scaleOrdinal().range(["foo", "bar"]);
  const s2 = s1.copy();
  s1.range(["bar", "foo"]);
  assert.strictEqual(s1(1), "bar");
  assert.strictEqual(s2(1), "foo");
  assert.deepStrictEqual(s2.range(), ["foo", "bar"]);
  s2.range(["foo", "baz"]);
  assert.strictEqual(s1(2), "foo");
  assert.strictEqual(s2(2), "baz");
  assert.deepStrictEqual(s1.range(), ["bar", "foo"]);
  assert.deepStrictEqual(s2.range(), ["foo", "baz"]);
});

// A legend feeds each observed datum through the scale; the same category can
// arrive as distinct objects whose primitive value is equal. Category identity
// must follow primitive coercion (InternMap), never the object reference.
it("ordinal(x) registers equivalent objects as one resident category", () => {
  const s = scaleOrdinal().range(["red", "green", "blue"]);
  const a = {valueOf: function() { return "a"; }};
  const b = {valueOf: function() { return "a"; }};
  assert.notStrictEqual(a, b);
  assert.strictEqual(s(a), "red");
  assert.strictEqual(s(b), "red");
  assert.strictEqual(s.domain().length, 1);
  assert.strictEqual(s.domain()[0], a);
  assert.strictEqual(s(1), "green");
  assert.strictEqual(s(new Number(1)), "green");
  assert.deepStrictEqual(s.domain(), [a, 1]);
  assert.strictEqual(s(new String("a")), "red");
  assert.strictEqual(s.domain().length, 2);
});

it("ordinal(x) treats distinct dates with equal time as one resident category", () => {
  const s = scaleOrdinal().range(["red", "green"]);
  const first = new Date(2001, 4, 13);
  assert.strictEqual(s(first), "red");
  assert.strictEqual(s(new Date(2001, 4, 13)), "red");
  assert.strictEqual(s.domain().length, 1);
  assert.strictEqual(s.domain()[0], first);
  assert.strictEqual(s(new Date(1970, 2, 1)), "green");
  assert.strictEqual(s(new Date(2001, 4, 13)), "red");
  assert.deepStrictEqual(s.domain(), [first, new Date(1970, 2, 1)]);
});

// New categories are appended in first-seen order. With a palette shorter than
// the domain, output colors recycle, so matching colors must not be mistaken
// for a stable domain: the registered domain contents are asserted directly.
it("ordinal(x) appends new categories in first-seen order despite color recycling", () => {
  const s = scaleOrdinal().range(["red", "green"]);
  assert.strictEqual(s("a"), "red");
  assert.strictEqual(s("b"), "green");
  assert.strictEqual(s("c"), "red");
  assert.strictEqual(s("d"), "green");
  assert.deepStrictEqual(s.domain(), ["a", "b", "c", "d"]);
  assert.strictEqual(s.domain().length, 4);
  assert.strictEqual(s("b"), "green");
  assert.strictEqual(s("d"), "green");
  assert.deepStrictEqual(s.domain(), ["a", "b", "c", "d"]);
});

// A second view copies the legend scale to lock the color mapping as it stood
// at copy time; categories registered later in the legend must not reach the
// copy, while categories already resident keep the same color in both views.
it("ordinal.copy() locks the color mapping of resident categories at copy time", () => {
  const legend = scaleOrdinal().range(["red", "green", "blue"]);
  legend("a");
  legend("b");
  const view = legend.copy();
  assert.strictEqual(view("a"), "red");
  assert.strictEqual(view("b"), "green");
  legend("c");
  legend("d");
  assert.strictEqual(legend("c"), "blue");
  assert.strictEqual(legend("d"), "red");
  assert.deepStrictEqual(legend.domain(), ["a", "b", "c", "d"]);
  assert.strictEqual(view("a"), "red");
  assert.strictEqual(view("b"), "green");
  assert.deepStrictEqual(view.domain(), ["a", "b"]);
});

it("ordinal.copy() keeps auto-registration state independent between the two views", () => {
  const legend = scaleOrdinal().range(["red", "green"]);
  legend("a");
  legend("b");
  const view = legend.copy();
  legend("c");
  assert.strictEqual(view("c"), "red");
  assert.deepStrictEqual(view.domain(), ["a", "b", "c"]);
  assert.deepStrictEqual(legend.domain(), ["a", "b", "c"]);
  view("d");
  assert.deepStrictEqual(view.domain(), ["a", "b", "c", "d"]);
  assert.deepStrictEqual(legend.domain(), ["a", "b", "c"]);
  assert.strictEqual(legend("d"), "green");
  assert.deepStrictEqual(legend.domain(), ["a", "b", "c", "d"]);
  assert.strictEqual(view("d"), "green");
});

// Only the implicit sentinel enables auto-registration; an explicitly
// configured unknown value (including undefined or null) means inputs outside
// the domain are returned as unknown and are never registered. A loose
// `i == null` / falsy guard would wrongly auto-register these inputs.
it("ordinal.unknown(x) treats undefined and null inputs as unknown, not new categories", () => {
  const s = scaleOrdinal().domain(["a"]).range(["red"]).unknown(undefined);
  assert.strictEqual(s(undefined), undefined);
  assert.strictEqual(s(null), undefined);
  assert.deepStrictEqual(s.domain(), ["a"]);
  s.unknown(null);
  assert.strictEqual(s(undefined), null);
  assert.strictEqual(s(null), null);
  assert.deepStrictEqual(s.domain(), ["a"]);
});

it("ordinal.unknown(x) returns unknown for unregistered equivalent objects without extending the domain", () => {
  const known = {valueOf: function() { return "a"; }};
  const s = scaleOrdinal().domain([known]).range(["red"]).unknown("gray");
  assert.strictEqual(s({valueOf: function() { return "a"; }}), "red");
  assert.strictEqual(s({valueOf: function() { return "b"; }}), "gray");
  assert.strictEqual(s(new Date(0)), "gray");
  assert.strictEqual(s.domain().length, 1);
  assert.strictEqual(s.domain()[0], known);
});

it("ordinal.copy() carries over the explicit unknown value and stays non-extending", () => {
  const s1 = scaleOrdinal().domain(["a"]).range(["red"]).unknown("gray");
  const s2 = s1.copy();
  assert.strictEqual(s2.unknown(), "gray");
  assert.strictEqual(s2("b"), "gray");
  assert.deepStrictEqual(s2.domain(), ["a"]);
  assert.deepStrictEqual(s1.domain(), ["a"]);
  s1.unknown(undefined);
  const s3 = s1.copy();
  assert.strictEqual(s3.unknown(), undefined);
  assert.strictEqual(s3(null), undefined);
  assert.deepStrictEqual(s3.domain(), ["a"]);
});
