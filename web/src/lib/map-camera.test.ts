import { describe, expect, test } from "bun:test";
import { type Camera, fit, reveal, zoomAt } from "./map-camera";

const screen = { w: 1000, h: 600 };
const pad = { top: 100, right: 300, bottom: 50, left: 20 };
const onScreen = (cam: Camera, x: number, y: number) => [cam.x + x * cam.z, cam.y + y * cam.z] as const;

describe("map camera", () => {
  test.each([[{ w: 3000, h: 500 }], [{ w: 500, h: 3000 }], [{ w: 100, h: 100 }]])("fit shows all of %p in the free part", (map) => {
    const cam = fit(map, screen, pad);
    const [left, top] = onScreen(cam, 0, 0);
    const [right, bottom] = onScreen(cam, map.w, map.h);
    expect(left).toBeGreaterThanOrEqual(pad.left);
    expect(top).toBeGreaterThanOrEqual(pad.top);
    expect(right).toBeLessThanOrEqual(screen.w - pad.right);
    expect(bottom).toBeLessThanOrEqual(screen.h - pad.bottom);
    expect(left - pad.left).toBeCloseTo(screen.w - pad.right - right);
    expect(cam.z).toBeLessThanOrEqual(1.15);
  });

  test("fit survives a screen smaller than its toolbars", () => {
    expect(fit({ w: 100, h: 100 }, { w: 10, h: 10 }, pad).z).toBeGreaterThan(0);
  });

  test("zooming keeps the point under the pointer in place, within limits", () => {
    const cam = { x: 40, y: -30, z: 0.8 };
    const spot = [(200 - cam.x) / cam.z, (300 - cam.y) / cam.z] as const;
    for (const factor of [0.001, 0.5, 1.3, 1000]) {
      const next = zoomAt(cam, factor, 200, 300);
      const [x, y] = onScreen(next, ...spot);
      expect(x).toBeCloseTo(200);
      expect(y).toBeCloseTo(300);
      expect(next.z).toBeGreaterThanOrEqual(0.2);
      expect(next.z).toBeLessThanOrEqual(2);
    }
  });

  test("a map fitted below the limit doesn't jump when zooming out", () => {
    expect(zoomAt({ x: 0, y: 0, z: 0.1 }, 0.5, 0, 0).z).toBe(0.1);
  });

  test("reveal moves only what's out of sight, and only as far as needed", () => {
    const cam = { x: 0, y: 0, z: 1 };
    expect(reveal(cam, { x: 100, y: 200, w: 200, h: 100 }, screen, pad)).toEqual(cam);
    expect(reveal(cam, { x: 650, y: 0, w: 200, h: 100 }, screen, pad)).toEqual({ x: -150, y: 100, z: 1 });
    expect(reveal(cam, { x: -50, y: 500, w: 200, h: 100 }, screen, pad)).toEqual({ x: 70, y: -50, z: 1 });
  });
});
