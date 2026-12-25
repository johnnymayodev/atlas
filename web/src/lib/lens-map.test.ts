import { describe, expect, test } from "bun:test";
import { canBend, lensMap } from "./lens-map";

describe("lens", () => {
  const width = 200;
  const height = 60;
  const map = lensMap(width, height, 30);
  const at = (x: number, y: number) => [...map.slice((y * width + x) * 4, (y * width + x) * 4 + 2)];

  test("leaves the middle alone and bends the rim inward", () => {
    expect(at(100, 30)).toEqual([128, 128]);
    expect(at(0, 30)[0]).toBeGreaterThan(200);
    expect(at(199, 30)[0]).toBeLessThan(60);
    expect(at(100, 0)[1]).toBeGreaterThan(200);
    expect(at(100, 59)[1]).toBeLessThan(60);
  });

  test("is the same on both sides", () => {
    for (const x of [0, 5, 12, 20]) {
      expect(Math.abs(at(x, 30)[0]! + at(199 - x, 30)[0]! - 256)).toBeLessThanOrEqual(1);
    }
  });

  test("handles boxes smaller than the rim", () => {
    expect(lensMap(1, 1, 99)).toHaveLength(4);
    expect(lensMap(8, 4, 0)).toHaveLength(8 * 4 * 4);
  });

  test("only Chromium gets it", () => {
    expect(canBend("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36")).toBe(true);
    expect(canBend("Mozilla/5.0 (X11; Linux x86_64; rv:145.0) Gecko/20100101 Firefox/145.0")).toBe(false);
    // Chrome on an iPhone is WebKit.
    expect(canBend("Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/140.0 Mobile Safari/604.1")).toBe(false);
  });
});
