import assert from "node:assert";
import {spawnSync} from "node:child_process";
import {it, describe, vi, afterEach} from "vitest";
import {runTimelineRulerContract} from "./timeline-ruler-contract.js";

// Regression coverage for the recording-editor time ruler:
//
//   recording instants (Date) -> time scale -> ruler pixels
//   ruler pixels -> scale.invert -> recording instants
//   calendar ticks / labels -> the same instants
//
// The shared contract module is plain Node code so it can be re-executed
// under different TZ settings; none of the expectations use the current
// date or the machine’s default time zone.

describe("timeline ruler: time-scale contract (in-process)", () => {
  afterEach(() => vi.useRealTimers());

  it("tick labels, screen positions and inverted instants describe the same points", () => {
    runTimelineRulerContract();
  });

  it("is independent of the current wall-clock date", () => {
    // Freeze the system clock at several arbitrary "today" values. The
    // contract only constructs footage dates from explicit calendar fields,
    // so the results must be identical no matter when the suite runs.
    const frozenDates = [
      new Date("1999-08-11T00:00:00Z"),
      new Date("2038-01-19T03:14:07Z"),
      new Date("2100-03-01T12:00:00Z")
    ];
    for (const frozen of frozenDates) {
      vi.setSystemTime(frozen);
      assert.strictEqual(Date.now(), +frozen);
      runTimelineRulerContract();
    }
  });
});

describe("timeline ruler: time-zone independence", () => {
  // Re-run the identical contract under several zones, including a DST zone,
  // a fixed-offset zone and a non-whole-hour offset. The assertions inside
  // the contract are zone-relative, so every run must pass; the DST branch
  // additionally proves the suite can observe non-uniform calendar days.
  const zones = ["UTC", "America/Los_Angeles", "Asia/Shanghai", "Asia/Kathmandu"];

  for (const zone of zones) {
    it(`passes unchanged with TZ=${zone}`, () => {
      const result = spawnSync(
        process.execPath,
        ["test/timeline-ruler-contract.js"],
        {
          cwd: process.cwd(),
          env: {...process.env, TZ: zone},
          encoding: "utf8"
        }
      );
      assert.strictEqual(result.status, 0,
        `contract failed under TZ=${zone}\nstdout: ${result.stdout}\nstderr: ${result.stderr}`);
      const report = JSON.parse(result.stdout);
      assert.strictEqual(report.ok, true);
      assert.ok(report.zone, "the subprocess reports its resolved IANA zone");
    });
  }

  it("produces distinct zone offsets, proving the runs exercise different calendars", () => {
    const reports = zones.map(zone => {
      const result = spawnSync(
        process.execPath,
        ["test/timeline-ruler-contract.js"],
        {cwd: process.cwd(), env: {...process.env, TZ: zone}, encoding: "utf8"}
      );
      assert.strictEqual(result.status, 0, result.stderr);
      return JSON.parse(result.stdout);
    });
    const offsets = new Set(reports.map(report => report.offset));
    assert.ok(offsets.size >= 3,
      `expected at least three distinct offsets across zones, got ${[...offsets].join(", ")}`);
  });
});
