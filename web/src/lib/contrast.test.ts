// Text on glass has to stay readable whatever is behind it, also in browsers
// that draw no blur. Reads the real tokens from index.css.
import { describe, expect, test } from "bun:test";

type Rgb = [number, number, number];

const css = await Bun.file(new URL("../index.css", import.meta.url)).text();
const [lightCss, darkCss] = css.split("@media (prefers-color-scheme: dark)") as [string, string];
const tokens = (text: string) =>
  Object.fromEntries([...text.matchAll(/--([\w-]+): (#[0-9a-f]{6,8});/g)].map((m) => [m[1]!, m[2]!]));
const themes = { light: tokens(lightCss), dark: { ...tokens(lightCss), ...tokens(darkCss) } };

const channel = (hex: string, i: number) => Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
const rgb = (hex: string): Rgb => [channel(hex, 0), channel(hex, 1), channel(hex, 2)];
const over = (top: string, below: Rgb): Rgb => {
  const alpha = top.length === 9 ? channel(top, 3) / 255 : 1;
  return rgb(top).map((c, i) => c * alpha + below[i]! * (1 - alpha)) as Rgb;
};
/** CSS `saturate(1.8)`, which the glass applies to its backdrop. */
const saturate = ([r, g, b]: Rgb): Rgb => {
  const grey = 0.213 * r + 0.715 * g + 0.072 * b;
  return [r, g, b].map((c) => Math.min(255, Math.max(0, grey + (c - grey) * 1.8))) as Rgb;
};
const luminance = (color: Rgb) => {
  const [r, g, b] = color.map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4)) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

describe.each(Object.entries(themes))("%s contrast is at least 4.5:1", (_, t) => {
  const check = (text: string, surface: Rgb) => expect(contrast(rgb(t[text]!), surface)).toBeGreaterThanOrEqual(4.5);
  const page = rgb(t.background!);
  const onGlass = ["foreground", "glass-muted-foreground"];

  test("on the page", () => {
    for (const surface of [page, rgb(t.card!), rgb(t.muted!)]) {
      for (const text of ["foreground", "muted-foreground", "info", "success", "warning", "destructive"]) check(text, surface);
    }
    check("primary-foreground", rgb(t.primary!));
    check("destructive", over(t.fill!, page));
  });

  test("regular glass, over anything the page can scroll under it", () => {
    for (const backdrop of ["background", "foreground", "success", "warning", "destructive", "info"]) {
      for (const text of onGlass) check(text, over(t.glass!, saturate(rgb(t[backdrop]!))));
    }
  });

  test("clear glass, over the lights behind the sidebar and the sign-in card", () => {
    for (const backdrop of ["background", "light-1", "light-2"]) {
      const surface = over(t["glass-clear"]!, saturate(rgb(t[backdrop]!)));
      for (const text of onGlass) check(text, surface);
      // The selected and hovered rows.
      for (const text of onGlass) check(text, over(t.fill!, surface));
      // An error on the sign-in card: `bg-destructive/15` with normal text.
      check("foreground", over(`${t.destructive}26`, surface));
    }
  });

  test("thick glass, where dialogs also use color for text", () => {
    for (const backdrop of ["background", "foreground"]) {
      const surface = over(t["glass-thick"]!, rgb(t[backdrop]!));
      for (const text of [...onGlass, "destructive"]) check(text, surface);
      check("destructive", over(t.fill!, surface));
    }
  });
});
