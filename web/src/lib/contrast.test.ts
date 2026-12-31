// Text has to stay readable on every surface, in both themes. Reads the real
// tokens from index.css.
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
const luminance = (color: Rgb) => {
  const [r, g, b] = color.map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4)) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

describe.each(Object.entries(themes))("%s theme", (_, t) => {
  const check = (text: string, surface: Rgb, atLeast = 4.5) =>
    expect({ text, surface, enough: contrast(rgb(t[text]!), surface) >= atLeast }).toEqual({ text, surface, enough: true });
  const tones = ["info", "success", "warning", "destructive"];

  test("text on the page, in boxes, and on marked rows", () => {
    for (const surface of ["background", "card", "muted", "selected"]) {
      for (const text of ["foreground", "muted-foreground", ...tones]) check(text, rgb(t[surface]!));
    }
  });

  test("text on notices, which are tinted with their tone", () => {
    for (const below of ["background", "card"]) {
      // `bg-destructive/10` and so on.
      for (const tone of tones) check("foreground", over(`${t[tone]}1a`, rgb(t[below]!)));
    }
  });

  test("buttons, the sidebar and the count in it", () => {
    check("primary-foreground", rgb(t.primary!));
    check("sidebar-foreground", rgb(t.sidebar!));
    check("sidebar-foreground", rgb(t["sidebar-accent"]!));
    check("sidebar-accent-foreground", rgb(t["sidebar-accent"]!));
    check("badge-foreground", rgb(t.badge!));
  });

  test("chart lines and bars stand out from their box", () => {
    for (const fill of ["series", "destructive-fill"]) check(fill, rgb(t.card!), 3);
  });
});
