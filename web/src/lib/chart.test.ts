import { describe, expect, test } from "bun:test";
import { axisTop, BYTE_TOPS, CPU_TOPS, nearest, paths, type Point, runs, scale, withNow } from "./chart";

const points = (...values: (number | null)[]): Point[] => values.map((value, i) => ({ at: i * 10, value }));
const GiB = 1024 ** 3;

describe("axis top", () => {
  test.each([
    [0.11, 1, CPU_TOPS, 0.2],
    [0.35, 1, CPU_TOPS, 0.6],
    [0.95, 1, CPU_TOPS, 1],
    [0, 1, CPU_TOPS, 0.02],
    [2.5 * GiB, 64 * GiB, BYTE_TOPS, 3 * GiB],
    // Never above what the container has.
    [1.4 * GiB, 1.5 * GiB, BYTE_TOPS, 1.5 * GiB],
  ])("a peak of %p with a maximum of %p", (peak, max, tops, top) => {
    expect(axisTop(points(0, peak, null), max, tops)).toBe(top);
  });

  test("a peak above the maximum still fits", () => {
    // The memory limit was lowered since.
    expect(axisTop(points(4 * GiB), 2 * GiB, BYTE_TOPS)).toBe(4 * GiB);
  });

  test("without any value it isn't zero, so nothing divides by it", () => {
    expect(axisTop([], 0, BYTE_TOPS)).toBeGreaterThan(0);
  });
});

describe("lines", () => {
  const s = scale(points(0, 0, 0), 1, { left: 0, right: 100, top: 0, bottom: 50 });

  test("time goes right and use goes up", () => {
    expect([s.x(0), s.x(20), s.y(0), s.y(1), s.at(50)]).toEqual([0, 100, 50, 0, 10]);
  });

  test("a gap isn't bridged", () => {
    expect(runs(points(1, null, null, 2, 3)).map((r) => r.map((p) => p.value))).toEqual([[1], [2, 3]]);
    expect(paths(points(1, null, 1), s).line).toBe("M0 0h0M100 0h0");
    expect(paths(points(null, 0.5, 1), s)).toEqual({ line: "M50 25L100 0", area: "M50 25L100 0L100 50L50 50Z" });
    expect(paths(points(null, null), s)).toEqual({ line: "", area: "" });
  });
});

test("ends at the live value, when there is one", () => {
  expect(withNow(points(1), { at: 5, value: 2 })).toEqual([{ at: 0, value: 1 }, { at: 5, value: 2 }]);
  expect(withNow(points(1), { at: 5, value: null })).toEqual(points(1));
  expect(withNow(points(1, 2), { at: 5, value: 3 })).toEqual(points(1, 2));
});

test("finds the point under the pointer", () => {
  expect(nearest(points(1, null, 3), 12)).toEqual({ at: 10, value: null });
  expect(nearest([], 5)).toBeNull();
});
