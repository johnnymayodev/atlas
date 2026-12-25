// What part of the map is on screen. No DOM here, so it can be tested.
import type { Rect } from "./map-layout";

/** Screen position = map position * z + (x, y). */
export type Camera = { x: number; y: number; z: number };
export type Size = { w: number; h: number };
/** What toolbars and the panel cover at the edges. */
export type Insets = { top: number; right: number; bottom: number; left: number };

const MIN = 0.2;
const MAX = 2;
/** Fitting a small map doesn't blow it up further than this. */
const MAX_FIT = 1.15;

/** The whole map, centered in the free part of the screen. */
export function fit(map: Size, screen: Size, pad: Insets): Camera {
  const w = Math.max(1, screen.w - pad.left - pad.right);
  const h = Math.max(1, screen.h - pad.top - pad.bottom);
  const z = Math.min(w / map.w, h / map.h, MAX_FIT);
  return { x: pad.left + (w - map.w * z) / 2, y: pad.top + (h - map.h * z) / 2, z };
}

/** Zooms by `factor`. The point under (px, py) stays where it is. */
export function zoomAt(cam: Camera, factor: number, px: number, py: number): Camera {
  // A map that was fitted below the limit can still zoom in, but not out.
  const z = Math.min(MAX, Math.max(Math.min(MIN, cam.z), cam.z * factor));
  return { x: px - ((px - cam.x) * z) / cam.z, y: py - ((py - cam.y) * z) / cam.z, z };
}

/** Moves just enough to bring `r` into the free part of the screen. */
export function reveal(cam: Camera, r: Rect, screen: Size, pad: Insets): Camera {
  const shift = (from: number, size: number, min: number, max: number) =>
    // The start wins when it doesn't fit.
    from < min || size > max - min ? min - from : from + size > max ? max - from - size : 0;
  return {
    x: cam.x + shift(cam.x + r.x * cam.z, r.w * cam.z, pad.left, screen.w - pad.right),
    y: cam.y + shift(cam.y + r.y * cam.z, r.h * cam.z, pad.top, screen.h - pad.bottom),
    z: cam.z,
  };
}
