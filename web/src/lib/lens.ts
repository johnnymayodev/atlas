// Bends what is behind a glass element at its rim, like the edge of a lens.
// Only Chromium can use an SVG filter as a backdrop. Everywhere else this does
// nothing, and index.css falls back to a plain blur.

import { canBend, lensMap } from "./lens-map";

const SVG = "http://www.w3.org/2000/svg";
let lastId = 0;

/** Give `el` a lens that follows its size. Returns the cleanup. */
export function attachLens(el: HTMLElement, bend = 46): () => void {
  if (!canBend(navigator.userAgent)) return () => {};
  const id = `lens-${++lastId}`;
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("aria-hidden", "true");
  svg.style.cssText = "position:absolute;width:0;height:0";
  document.body.append(svg);

  let size = "";
  const draw = () => {
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    if (!width || !height || size === `${width}x${height}`) return;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return;
    size = `${width}x${height}`;
    const radius = Number.parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
    context.putImageData(new ImageData(lensMap(width, height, radius), width, height), 0, 0);
    // Only numbers and a data: URL that was made here go into this markup.
    svg.innerHTML = `
      <filter id="${id}" x="0" y="0" width="${width}" height="${height}" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB">
        <feImage href="${canvas.toDataURL()}" x="0" y="0" width="${width}" height="${height}" result="map"/>
        <feGaussianBlur in="SourceGraphic" stdDeviation="5" result="soft"/>
        <feDisplacementMap in="soft" in2="map" scale="${bend}" xChannelSelector="R" yChannelSelector="G"/>
      </filter>`;
    el.style.setProperty("--lens", `url(#${id})`);
  };

  const observer = new ResizeObserver(draw);
  observer.observe(el);
  return () => {
    observer.disconnect();
    el.style.removeProperty("--lens");
    svg.remove();
  };
}
