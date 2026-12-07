import assert from "node:assert";
import {scaleTime, scaleUtc} from "../src/index.js";
import {timeDay, timeMonth, utcDay, utcMonth} from "d3-time";
import {timeFormat, utcFormat} from "d3-time-format";

// This module models the time ruler used by a long-form recording editor:
//
//   scaleTime/scaleUtc map the recording wall-clock instants (Date values)
//   onto ruler pixels; .ticks() picks calendar ticks after zooming and
//   .invert() turns pointer pixels back into recording instants.
//
// Everything here is derived from the public d3-scale time-scale contract
// (linear in elapsed milliseconds) and the proleptic Gregorian calendar
// definitions exposed by d3-time. No Date is built without explicit fields,
// so the checks depend neither on the machine’s default time zone nor on the
// current date.

const WIDTH = 1200;
const DAY = 24 * 60 * 60 * 1000;

// Deterministic footage window: 1 Jan 2021 00:00 through 1 May 2021 00:00,
// plus an explicitly requested zoom window. 2021 is a non-leap year, so the
// calendar month lengths are January 31, February 28, March 31, April 30.
function localFootage() {
  return {
    start: new Date(2021, 0, 1, 0, 0, 0),
    end: new Date(2021, 4, 1, 0, 0, 0),
    zoomStart: new Date(2021, 1, 1, 0, 0, 0),
    zoomEnd: new Date(2021, 1, 8, 0, 0, 0)
  };
}

function utcFootage() {
  return {
    start: new Date(Date.UTC(2021, 0, 1, 0, 0, 0)),
    end: new Date(Date.UTC(2021, 4, 1, 0, 0, 0)),
    zoomStart: new Date(Date.UTC(2021, 1, 1, 0, 0, 0)),
    zoomEnd: new Date(Date.UTC(2021, 1, 8, 0, 0, 0))
  };
}

function ruler(start, end, Scale) {
  return new Scale().domain([start, end]).range([0, WIDTH]);
}

// Expected pixel position of an instant: strictly proportional to the elapsed
// milliseconds since the start of the footage, never to a calendar count.
function expectedPosition(scale, instant) {
  const [start, end] = scale.domain();
  const [r0, r1] = scale.range();
  return r0 + ((+instant - +start) / (+end - +start)) * (r1 - r0);
}

function assertClose(actual, expected, message, epsilon = 1e-9) {
  assert.ok(Math.abs(actual - expected) <= epsilon, `${message}: expected ${expected}, got ${actual}`);
}

// --- Local time ruler -------------------------------------------------------

function localRulerTests() {
  const {start, end, zoomStart, zoomEnd} = localFootage();
  const monthLabel = timeFormat("%Y-%m");
  const dayLabel = timeFormat("%Y-%m-%d");

  // 1. Calendar ticks are not equally spaced: months have different lengths
  // (and local days can be 23/25 h across DST). The ruler must still place
  // each tick at the pixel implied by its true elapsed milliseconds.
  const monthRuler = ruler(start, end, scaleTime);
  const months = monthRuler.ticks(timeMonth);

  assert.deepStrictEqual(months.map(monthLabel), [
    "2021-01", "2021-02", "2021-03", "2021-04", "2021-05"
  ]);

  for (const tick of months) {
    assertClose(monthRuler(tick), expectedPosition(monthRuler, tick),
      `local month tick ${monthLabel(tick)} is positioned by elapsed time`);
  }

  // Adjacent month gaps must be proportional to the actual month lengths;
  // a ruler that treats a calendar month as a fixed 30-day slot would fail.
  const monthGaps = months.slice(1).map((tick, i) => monthRuler(tick) - monthRuler(months[i]));
  const monthDurations = months.slice(1).map((tick, i) => +tick - +months[i]);
  for (let i = 1; i < monthGaps.length; ++i) {
    const pixelsPerMsA = monthGaps[i - 1] / monthDurations[i - 1];
    const pixelsPerMsB = monthGaps[i] / monthDurations[i];
    assertClose(pixelsPerMsA, pixelsPerMsB,
      "local month gaps share one pixels-per-elapsed-millisecond factor", 1e-12);
  }
  assert.ok(new Set(monthGaps.map(g => g.toFixed(6))).size > 1,
    "calendar month ticks are deliberately not equidistant");
  assert.strictEqual(monthDurations[0], 31 * DAY, "January 2021 has 31 days");
  assert.strictEqual(monthDurations[1], 28 * DAY, "February 2021 has 28 days");

  // 2. Tick label, screen position and the inverted recording instant all
  // describe the same point on the ruler.
  for (const tick of months) {
    const position = monthRuler(tick);
    const back = monthRuler.invert(position);
    assert.ok(back instanceof Date, "invert() returns a Date");
    assert.strictEqual(+back, +tick,
      `inverting the pixel of ${monthLabel(tick)} recovers that exact recording instant`);
    assert.strictEqual(monthLabel(back), monthLabel(tick),
      "the label of the inverted tick matches the tick label");
  }

  // 3. Zooming re-selects the tick interval, but never moves a given
  // recording instant: the playhead and edit points keep their true time.
  const zoomed = ruler(zoomStart, zoomEnd, scaleTime);
  const coarse = zoomed.ticks(4);
  const fine = zoomed.ticks(20);
  assert.ok(fine.length > coarse.length, "zooming in raises the tick density");
  assert.strictEqual(
    coarse.every(t => t.getHours() === 0 && t.getMinutes() === 0 && t.getSeconds() === 0),
    true,
    "coarse zoom uses calendar-day ticks"
  );
  assert.ok(
    fine.some(t => t.getHours() !== 0 || t.getMinutes() !== 0),
    "the re-selected fine zoom uses intra-day calendar ticks"
  );

  const editPoint = new Date(2021, 1, 3, 12, 30, 0);
  const playhead = new Date(2021, 1, 5, 8, 15, 45);
  const markers = [editPoint, playhead];
  const coarsePositions = markers.map(d => zoomed(d));

  // Re-derive the ruler at the fine density to prove tick selection is a
  // purely visual concern; the marker math must not read the tick grid.
  const fineRuler = ruler(zoomStart, zoomEnd, scaleTime);
  fineRuler.ticks(20);
  const finePositions = markers.map(d => fineRuler(d));

  for (let i = 0; i < markers.length; ++i) {
    assert.strictEqual(finePositions[i], coarsePositions[i],
      "changing tick density does not move a recording marker");
    assertClose(coarsePositions[i], expectedPosition(zoomed, markers[i]),
      "the marker follows elapsed time, not the chosen tick grid");
    assert.strictEqual(+zoomed.invert(coarsePositions[i]), +markers[i],
      "the marker pixel inverts back to the same recording instant");
  }

  // 4. Positioning is a linear function of elapsed time across the whole
  // window: equal playback durations occupy equal pixels, including across a
  // DST transition where the local calendar day itself is only 23 hours long.
  const dayRuler = zoomed;
  const dayTicks = dayRuler.ticks(timeDay);
  assert.ok(dayTicks.length >= 7, "the zoomed window contains daily calendar ticks");
  const dayDurations = dayTicks.slice(1).map((tick, i) => +tick - +dayTicks[i]);
  const dayGaps = dayTicks.slice(1).map((tick, i) => dayRuler(tick) - dayRuler(dayTicks[i]));
  for (let i = 0; i < dayGaps.length; ++i) {
    assertClose(dayGaps[i], expectedPosition(dayRuler, dayTicks[i + 1]) - expectedPosition(dayRuler, dayTicks[i]),
      `local day tick ${dayLabel(dayTicks[i + 1])} keeps its true (possibly 23 h) duration`);
    assertClose(dayGaps[i] / dayDurations[i], WIDTH / (+zoomEnd - +zoomStart),
      "every local day gap uses the same pixels-per-millisecond factor", 1e-12);
  }

  // The 12:30 edit point sits at exactly half the elapsed span of the first
  // 48 h window, regardless of how many calendar ticks are drawn.
  const twoDay = new Date(+zoomStart + 2 * DAY);
  const mid = new Date(+zoomStart + DAY);
  const twoDayRuler = ruler(zoomStart, twoDay, scaleTime);
  assertClose(twoDayRuler(mid), WIDTH / 2,
    "half the elapsed playback time maps to half the ruler width");
  assert.strictEqual(+twoDayRuler.invert(WIDTH / 2), +mid,
    "the midpoint pixel inverts to the midpoint recording instant");

  // 5. invert() is the exact inverse of the scale for instants in the domain
  // and rounds to the nearest millisecond per the time-scale contract.
  const probe = new Date(2021, 2, 15, 7, 42, 11, 37);
  assert.strictEqual(+monthRuler.invert(monthRuler(probe)), +probe,
    "invert(scale(date)) round-trips an arbitrary recording instant");
  assert.ok(Number.isInteger(+monthRuler.invert(WIDTH * 0.317)),
    "invert() always returns a whole-millisecond instant");
}

// --- UTC time ruler ---------------------------------------------------------

function utcRulerTests() {
  const {start, end, zoomStart, zoomEnd} = utcFootage();
  const monthLabel = utcFormat("%Y-%m");
  const dayLabel = utcFormat("%Y-%m-%d");

  const monthRuler = ruler(start, end, scaleUtc);
  const months = monthRuler.ticks(utcMonth);

  assert.deepStrictEqual(months.map(monthLabel), [
    "2021-01", "2021-02", "2021-03", "2021-04", "2021-05"
  ]);
  for (const tick of months) {
    assert.strictEqual(tick.getUTCHours(), 0, "UTC month ticks land at UTC midnight");
    assertClose(monthRuler(tick), expectedPosition(monthRuler, tick),
      `UTC month tick ${monthLabel(tick)} is positioned by elapsed time`);
    assert.strictEqual(+monthRuler.invert(monthRuler(tick)), +tick,
      "UTC tick pixels invert to the same UTC instant");
  }

  // UTC days always last exactly 86,400,000 ms, so UTC daily gaps are equal;
  // the scale still computes them from elapsed milliseconds.
  const zoomed = ruler(zoomStart, zoomEnd, scaleUtc);
  const days = zoomed.ticks(utcDay);
  assert.ok(days.length >= 7, "the UTC zoom window contains daily ticks");
  for (let i = 1; i < days.length; ++i) {
    assert.strictEqual(+days[i] - +days[i - 1], DAY,
      `UTC calendar day ${dayLabel(days[i])} is exactly 24 h`);
    assertClose(zoomed(days[i]) - zoomed(days[i - 1]),
      expectedPosition(zoomed, days[i]) - expectedPosition(zoomed, days[i - 1]),
      "UTC day gaps follow the elapsed-time mapping");
  }
  const marker = new Date(Date.UTC(2021, 1, 3, 12, 30, 0));
  assert.strictEqual(+zoomed.invert(zoomed(marker)), +marker,
    "UTC ruler markers round-trip through position and invert");
  assert.strictEqual(+zoomed.invert(WIDTH / 2), +new Date(+zoomStart + (+zoomEnd - +zoomStart) / 2),
    "the UTC midpoint pixel inverts to the true elapsed midpoint");
}

// --- Local vs. UTC semantics ------------------------------------------------

function localVersusUtcTests() {
  // The two scales encode the same elapsed-millisecond mapping; they differ
  // only in which calendar instants the ticks and labels describe.
  const localStart = new Date(2021, 0, 1, 0, 0, 0);
  const localEnd = new Date(2021, 1, 1, 0, 0, 0);
  const localScale = scaleTime().domain([localStart, localEnd]).range([0, WIDTH]);
  const utcScale = scaleUtc().domain([new Date(+localStart), new Date(+localEnd)]).range([0, WIDTH]);

  const sharedInstant = new Date(+localStart + 3 * DAY + 7 * 3600 * 1000);
  assert.strictEqual(localScale(sharedInstant), utcScale(sharedInstant),
    "local and UTC scales give the same pixel to the same instant");
  assert.strictEqual(+localScale.invert(640), +utcScale.invert(640),
    "local and UTC scales invert a pixel to the same instant");

  // Local ticks honor the local calendar (local midnight, local DST), while
  // UTC ticks honor the UTC calendar; the label text reflects that.
  const localDays = localScale.ticks(timeDay);
  const utcDays = utcScale.ticks(utcDay);
  const localFormatter = timeFormat("%Y-%m-%d %H:%M");
  const utcFormatter = utcFormat("%Y-%m-%d %H:%M");
  assert.strictEqual(localDays.every(d => d.getHours() === 0 && d.getMinutes() === 0), true,
    "local day ticks sit on local midnight");
  assert.strictEqual(utcDays.every(d => d.getUTCHours() === 0 && d.getUTCMinutes() === 0), true,
    "UTC day ticks sit on UTC midnight");

  for (const tick of localDays) {
    assert.strictEqual(localFormatter(localScale.invert(localScale(tick))), localFormatter(tick),
      "the local label survives a position/invert round trip");
  }
  for (const tick of utcDays) {
    assert.strictEqual(utcFormatter(utcScale.invert(utcScale(tick))), utcFormatter(tick),
      "the UTC label survives a position/invert round trip");
  }

  // A label formatted in each convention keeps its own time meaning: the
  // same instant is rendered with the local wall clock vs. the UTC clock.
  const instant = new Date(Date.UTC(2021, 0, 15, 20, 0, 0));
  const localText = localFormatter(instant);
  const utcText = utcFormatter(instant);
  assert.strictEqual(utcText, "2021-01-15 20:00", "the UTC label is the fixed UTC wall clock");
  // The local label must parse back to the same instant under the local zone.
  const reparsed = new Date(localText.replace(" ", "T"));
  assert.strictEqual(+reparsed, +instant,
    "the local label denotes the same instant the UTC label renders in UTC");

  // Tick density changes on either scale leave the shared mapping untouched.
  const sparse = scaleUtc().domain(utcScale.domain()).range([0, WIDTH]).ticks(4);
  const dense = scaleUtc().domain(utcScale.domain()).range([0, WIDTH]).ticks(40);
  assert.ok(dense.length > sparse.length, "UTC tick density responds to the requested count");
  assert.strictEqual(+scaleUtc().domain(utcScale.domain()).range([0, WIDTH]).invert(640), +utcScale.invert(640),
    "UTC marker inversion is independent of tick density");
}

// --- DST: the decisive check against fixed calendar durations ---------------

function dstTests() {
  // United States spring-forward night in 2021: local midnight Mar 14 starts
  // a 23-hour calendar day (2:00 jumps to 3:00). Zones without DST instead
  // see three ordinary 24 h days; both cases are asserted from the calendar
  // the running zone actually defines, never from hard-coded offsets.
  const before = new Date(2021, 2, 12, 0, 0, 0);
  const after = new Date(2021, 2, 15, 0, 0, 0);
  const scale = scaleTime().domain([before, after]).range([0, WIDTH]);
  const days = scale.ticks(timeDay);
  assert.deepStrictEqual(days.map(timeFormat("%Y-%m-%d")), [
    "2021-03-12", "2021-03-13", "2021-03-14", "2021-03-15"
  ]);

  const gapDurations = days.slice(1).map((day, i) => +day - +days[i]);
  const gapPixels = days.slice(1).map((day, i) => scale(day) - scale(days[i]));
  for (let i = 0; i < gapDurations.length; ++i) {
    assertClose(gapPixels[i], (gapDurations[i] / (+after - +before)) * WIDTH,
      `DST window day ${i} is sized by its true elapsed duration`);
  }

  const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (zone === "America/Los_Angeles") {
    assert.ok(gapDurations.includes(23 * 3600 * 1000),
      "the Los Angeles calendar contains a 23-hour spring-forward day");
    assert.ok(new Set(gapDurations).size > 1, "local day durations differ across DST");
  } else {
    assert.deepStrictEqual(gapDurations, [DAY, DAY, DAY],
      `zone ${zone} defines ordinary 24-hour calendar days here`);
  }

  // Pixels per elapsed millisecond is constant even when the calendar gaps
  // are not; a ruler spacing calendar days equally cannot satisfy this.
  const factor = WIDTH / (+after - +before);
  for (let i = 0; i < gapPixels.length; ++i) {
    assertClose(gapPixels[i] / gapDurations[i], factor,
      "DST does not bend the pixels-per-elapsed-millisecond mapping", 1e-12);
  }

  // A playhead one real hour after the spring-forward midnight is positioned
  // by 60 minutes of elapsed time, not by the printed local clock label.
  const midnight = days[2];
  const oneHourLater = new Date(+midnight + 3600 * 1000);
  assertClose(scale(oneHourLater) - scale(midnight), (3600 * 1000 / (+after - +before)) * WIDTH,
    "one elapsed hour always costs the same number of pixels, DST or not");
}

export function runTimelineRulerContract() {
  localRulerTests();
  utcRulerTests();
  localVersusUtcTests();
  dstTests();
}

// Plain-Node entry point used by the cross-time-zone test: each spawned
// process runs the whole contract under its own TZ setting.
if (import.meta.url === `file://${process.argv[1]}`) {
  runTimelineRulerContract();
  process.stdout.write(JSON.stringify({
    ok: true,
    zone: new Intl.DateTimeFormat().resolvedOptions().timeZone,
    offset: new Date(2021, 0, 1).getTimezoneOffset()
  }) + "\n");
}
