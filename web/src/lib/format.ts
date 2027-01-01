const UNITS = ["B", "KiB", "MiB", "GiB", "TiB"];

/** `precise` keeps a decimal below 100 GiB, for amounts that are compared with each other. */
export function bytes(n: number, precise = false): string {
  let i = 0;
  let v = n;
  while (v >= 1024 && i < UNITS.length - 1) {
    v /= 1024;
    i++;
  }
  return `${i >= 3 && v < (precise ? 100 : 10) ? v.toFixed(1) : Math.round(v)} ${UNITS[i]}`;
}

/** Rounded down, like the server does, so a bar never says 80% before it counts as 80%. */
export function percent(used: number | null, total: number | null): number | null {
  if (used === null || !total) return null;
  return Math.min(100, Math.floor((used * 100) / total));
}

/** `at` and `now` in ms. */
export function ago(at: number, now: number): string {
  const min = Math.floor((now - at) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const hours = Math.floor(min / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} d ago`;
}

export function duration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${s % 60}s`;
  return `${s}s`;
}

/** `sha256:921f9adcb868…` → `921f9adcb868`, the way Docker shortens it. */
export function shortDigest(digest: string): string {
  return digest.replace(/^sha256:/, "").slice(0, 12);
}

/** Drop the digest of a pinned reference; the UI says "Pinned" instead. */
export function shortImage(ref: string): string {
  return ref.replace(/@sha256:[0-9a-f]+$/, "");
}
