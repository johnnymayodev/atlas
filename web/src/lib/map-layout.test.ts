import { describe, expect, test } from "bun:test";
import { mapLayout, type Rect } from "./map-layout";

const ids = (n: number) => Array.from({ length: n }, (_, i) => 201 + i);
const overlap = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inside = (r: Rect, [x, y]: [number, number]) => x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h;

/** Points along a path made of M, C and H, close enough together to hit any node. */
function points(d: string): [number, number][] {
  const out: [number, number][] = [];
  let at: [number, number] = [0, 0];
  for (const [, cmd, args] of d.matchAll(/([MCH])([^MCH]*)/g)) {
    const n = args!.trim().split(/\s+/).map(Number);
    const from = at;
    if (cmd === "M") at = [n[0]!, n[1]!];
    if (cmd === "H") at = [n[0]!, from[1]];
    if (cmd === "C") at = [n[4]!, n[5]!];
    const [c1, c2] = cmd === "C" ? [[n[0]!, n[1]!], [n[2]!, n[3]!]] : [from, at];
    for (let i = 0; cmd !== "M" && i <= 100; i++) {
      const t = i / 100;
      const on = (k: 0 | 1) => (1 - t) ** 3 * from[k] + 3 * (1 - t) ** 2 * t * c1![k]! + 3 * (1 - t) * t ** 2 * c2![k]! + t ** 3 * at[k];
      out.push([on(0), on(1)]);
    }
  }
  return out;
}

const counts = [0, 1, 2, 3, 6, 11, 12, 25, 40, 41, 100];

describe.each(counts)("a map of %d containers", (n) => {
  const map = mapLayout(ids(n));
  const boxes: Rect[] = [map.host, ...map.nodes];

  test("has every container once, with a wire", () => {
    expect(map.nodes.map((x) => x.id).sort((a, b) => a - b)).toEqual(ids(n));
    expect(map.wires.map((x) => x.id)).toEqual(map.nodes.map((x) => x.id));
  });

  test("has no overlaps, and everything is inside it", () => {
    boxes.forEach((a, i) => {
      expect(boxes.slice(i + 1).filter((b) => overlap(a, b))).toEqual([]);
      expect(a.x >= 0 && a.y >= 0 && a.x + a.w <= map.w && a.y + a.h <= map.h).toBe(true);
    });
  });

  test("no wire goes through a node, and each ends at its own", () => {
    for (const [i, wire] of map.wires.entries()) {
      const path = points(wire.d);
      expect(boxes.filter((b) => path.some((p) => inside(b, p)))).toEqual([]);
      const node = map.nodes[i]!;
      const [x, y] = path.at(-1)!;
      expect(x === node.x || x === node.x + node.w).toBe(true);
      expect(y).toBeCloseTo(node.y + node.h / 2);
    }
  });

  test("no two wires share a lane", () => {
    const lanes = map.wires.flatMap(({ d }) => [...d.matchAll(/ (\S+)H(\S+)/g)].map((m) => `${m[1]} ${m[2]}`));
    expect(new Set(lanes).size).toBe(lanes.length);
  });

  test("is the same every time", () => {
    expect(mapLayout(ids(n))).toEqual(map);
  });
});

test("the IDs only decide who goes where, not the shape", () => {
  const other = mapLayout(ids(11).map((id) => id * 3));
  expect(other.nodes.map(({ x, y }) => [x, y])).toEqual(mapLayout(ids(11)).nodes.map(({ x, y }) => [x, y]));
});

test("containers go column by column from left to right", () => {
  const nodes = mapLayout(ids(40)).nodes;
  const sorted = [...nodes].sort((a, b) => a.x - b.x || a.y - b.y);
  expect(nodes.map((n) => n.id)).toEqual(ids(40));
  expect(sorted).toEqual(nodes);
});
