// Where the map puts the host, the containers and the wires between them. It
// depends on the IDs only, so nothing moves when a state changes. No DOM here,
// so it can be tested.

export type Rect = { x: number; y: number; w: number; h: number };
export type MapLayout = {
  w: number;
  h: number;
  host: Rect;
  nodes: (Rect & { id: number })[];
  /** An SVG path per container, from the host to its node. */
  wires: { id: number; d: string }[];
};

const HOST = { w: 300, h: 264 };
const NODE = { w: 220, h: 112 };
/** From one node to the next in a column. */
const PITCH = NODE.h + 52;
/** Between the host and the first column, where all wires fan out. */
const FAN = 120;
/** Between two columns. */
const GAP = 88;
/** The most wires in the same gap can be apart. */
const LANE = 9;
/** A common screen without its toolbars. The number of columns is picked to fill it. */
const SCREEN = { w: 1400, h: 760 };

/** The near edge of a column, counted from the middle of the host. */
const columnX = (col: number) => HOST.w / 2 + FAN + col * (NODE.w + GAP);

/** `count` split over columns, with the bigger ones next to the host. */
function split(count: number, cols: number): number[] {
  const sizes: number[] = [];
  for (let left = count, c = cols; c > 0; c--) {
    sizes.push(Math.ceil(left / c));
    left -= Math.ceil(left / c);
  }
  return sizes.filter((n) => n > 0);
}

/** How many columns a side needs to keep the map as large as possible on a screen. */
function columnCount(perSide: number): number {
  const shrink = (cols: number) => {
    const rows = Math.ceil(perSide / cols) + (cols > 1 ? 0.5 : 0);
    return Math.max((2 * (columnX(cols - 1) + NODE.w)) / SCREEN.w, Math.max(HOST.h, rows * PITCH) / SCREEN.h);
  };
  let cols = 1;
  while (cols < perSide && shrink(cols + 1) < shrink(cols)) cols++;
  return cols;
}

type Slot = { col: number; row: number };

/**
 * The slots of one side, outer column last. Rows count from the middle of the
 * host. Every other column sits half a row lower, so each node has a gap next
 * to it in the column before, and its wire can go through there.
 */
function slots(sizes: number[]): Slot[] {
  const first = (sizes[0] ?? 1) % 2 ? 0 : 0.5;
  return sizes.flatMap((size, col) => {
    const shift = (first + col / 2) % 1;
    // As close to the middle as the column's rows allow.
    const top = Math.floor(-(size - 1) / 2 - shift) + shift;
    return Array.from({ length: size }, (_, i) => ({ col, row: top + i }));
  });
}

/** The row at which a wire passes each column on its way out, then the node's own row. */
function lanes({ col, row }: Slot): number[] {
  const rows = [row];
  // The column before has a gap here. In the one before that is a node, so
  // move half a row towards the middle, and so on.
  for (let c = col - 1; c >= 0; c--) {
    const next = rows[0]!;
    rows.unshift(c === col - 1 ? next : next > 0 ? next - 0.5 : next + 0.5);
  }
  return rows;
}

const round = (n: number) => Math.round(n * 10) / 10;

export function mapLayout(ids: readonly number[]): MapLayout {
  const leftCount = Math.ceil(ids.length / 2);
  const cols = columnCount(leftCount);
  const sides = [slots(split(leftCount, cols)), slots(split(ids.length - leftCount, cols))] as const;
  // IDs go column by column from left to right, so Tab and the eye agree.
  const placed = [
    ...sides[0].map((s) => ({ ...s, dir: -1 })).sort((a, b) => b.col - a.col || a.row - b.row),
    ...sides[1].map((s) => ({ ...s, dir: 1 })),
  ].map((s, i) => ({ ...s, id: ids[i]! }));

  // Wires that share a gap run next to each other, in the order of their nodes.
  const shared = new Map<string, number[]>();
  const key = (dir: number, col: number, row: number) => `${dir} ${col} ${row}`;
  const byRow = [...placed].sort((a, b) => a.row - b.row || a.col - b.col);
  for (const p of byRow) {
    lanes(p)
      .slice(0, -1)
      .forEach((row, col) => {
        const k = key(p.dir, col, row);
        shared.set(k, [...(shared.get(k) ?? []), p.id]);
      });
  }

  const reach = Math.max(HOST.h / 2, ...placed.map((p) => Math.abs(p.row) * PITCH + NODE.h / 2));
  const half = Math.max(HOST.w / 2, ...placed.map((p) => columnX(p.col) + NODE.w));

  const wires = placed.map((p) => {
    const x = (fromMiddle: number) => round(half + p.dir * fromMiddle);
    let from = { x: HOST.w / 2, y: reach };
    let d = `M${x(from.x)} ${round(from.y)}`;
    const rows = lanes(p);
    rows.forEach((row, col) => {
      let y = reach + row * PITCH;
      if (col < p.col) {
        const group = shared.get(key(p.dir, col, row))!;
        const step = Math.min(LANE, (PITCH - NODE.h - 16) / group.length);
        y += (group.indexOf(p.id) - (group.length - 1) / 2) * step;
      }
      const near = columnX(col);
      const mid = x((from.x + near) / 2);
      d += `C${mid} ${round(from.y)} ${mid} ${round(y)} ${x(near)} ${round(y)}`;
      if (col < p.col) d += `H${x(near + NODE.w)}`;
      from = { x: near + NODE.w, y };
    });
    return { id: p.id, d };
  });

  return {
    w: 2 * half,
    h: 2 * reach,
    host: { x: half - HOST.w / 2, y: reach - HOST.h / 2, ...HOST },
    nodes: placed.map((p) => ({
      id: p.id,
      x: half + (p.dir < 0 ? -columnX(p.col) - NODE.w : columnX(p.col)),
      y: reach + p.row * PITCH - NODE.h / 2,
      ...NODE,
    })),
    wires,
  };
}
