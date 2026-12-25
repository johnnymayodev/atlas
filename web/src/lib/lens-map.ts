// The maths behind lib/lens.ts, without the DOM so it can be tested.

/** How far in from the edge the bend reaches, in px. */
const RIM = 22;

/** Firefox and Safari accept the CSS but don't draw it, so ask for the engine. */
export function canBend(userAgent: string): boolean {
  return /\bChrome\//.test(userAgent);
}

/**
 * RGBA pixels of a displacement map for a rounded box: red moves the backdrop
 * sideways, green up and down, and 128 leaves it where it is.
 */
export function lensMap(width: number, height: number, radius: number): Uint8ClampedArray<ArrayBuffer> {
  const map = new Uint8ClampedArray(width * height * 4);
  const r = Math.min(radius, width / 2, height / 2);
  const rim = Math.min(RIM, width / 2, height / 2);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // From the center, and from the center of the nearest corner's circle.
      const cx = x + 0.5 - width / 2;
      const cy = y + 0.5 - height / 2;
      const qx = Math.abs(cx) - width / 2 + r;
      const qy = Math.abs(cy) - height / 2 + r;
      const corner = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
      const toEdge = r - corner - Math.min(Math.max(qx, qy), 0);
      let nx = 0;
      let ny = 0;
      if (corner > 0) {
        nx = Math.max(qx, 0) / corner;
        ny = Math.max(qy, 0) / corner;
      } else if (qx > qy) nx = 1;
      else ny = 1;
      const bend = 127 * Math.min(1, Math.max(0, 1 - toEdge / rim)) ** 2;
      map.set([128 - bend * nx * Math.sign(cx), 128 - bend * ny * Math.sign(cy), 128, 255], (y * width + x) * 4);
    }
  }
  return map;
}
