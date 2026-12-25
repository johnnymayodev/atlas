import { Minus, Plus } from "lucide-react";
import { type FocusEvent, type PointerEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Glass } from "@/components/ui/glass";
import { type Camera, fit, type Insets, reveal, type Size, zoomAt } from "@/lib/map-camera";
import type { MapLayout, Rect } from "@/lib/map-layout";
import { cn } from "@/lib/utils";

/** What the toolbars cover. The panel comes on top of that. */
const PAD: Insets = { top: 92, right: 28, bottom: 84, left: 28 };
/** The panel's width with its margin, see `split:w-110` in panel.tsx. */
const PANEL = 460;
/** A pointer that moves less than this is a click. */
const CLICK = 5;
const STEP = 1.25;
/** How long after the last move the map counts as still. */
const SETTLE = 200;

type Point = { x: number; y: number };
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Pans with a drag or the wheel, and zooms with Ctrl + wheel, a pinch or the
 * buttons. Until someone does, it keeps the whole map in view. It fills the
 * window, so pointer positions need no offset.
 */
export function MapCanvas({ layout, top, selected, children }: {
  layout: MapLayout;
  /** Where the notices below the toolbar end, or 0 without any. */
  top: number;
  /** The node whose panel is open. It stays in view next to the panel. */
  selected: Rect | null;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size | null>(null);
  // `glide` moves there smoothly. Not while dragging.
  const [{ cam, glide }, setState] = useState<{ cam: Camera; glide: boolean }>({ cam: { x: 0, y: 0, z: 1 }, glide: false });
  const [moving, setMoving] = useState(false);
  const settle = useRef<ReturnType<typeof setTimeout>>(undefined);
  const placed = useRef(false);
  const fitted = useRef(true);
  const right = PAD.right + (selected ? PANEL : 0);
  const free = { ...PAD, top: Math.max(PAD.top, top && top + 16) };

  useLayoutEffect(() => {
    const el = ref.current!;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (!size) return;
    const animate = placed.current;
    placed.current = true;
    setState((s) => {
      // The panel moves the map, but doesn't shrink it, so the names stay readable.
      const cam = fitted.current ? fit(layout, size, free) : s.cam;
      return { cam: selected ? reveal(cam, selected, size, { ...free, right }) : cam, glide: animate };
    });
  }, [layout, size, free.top, right, selected]);

  const move = (change: (cam: Camera) => Camera, smooth = false) => {
    fitted.current = false;
    setState((s) => ({ cam: change(s.cam), glide: smooth }));
    if (smooth) return;
    setMoving(true);
    clearTimeout(settle.current);
    settle.current = setTimeout(() => setMoving(false), SETTLE);
  };
  useEffect(() => () => clearTimeout(settle.current), []);

  // Not onWheel: React's listener is passive, so it can't stop the browser's own zoom.
  useEffect(() => {
    const el = ref.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const unit = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
      const [dx, dy] = [e.deltaX * unit, e.deltaY * unit];
      if (e.ctrlKey || e.metaKey) move((c) => zoomAt(c, Math.exp(-Math.max(-50, Math.min(50, dy)) / 200), e.clientX, e.clientY));
      else move((c) => ({ ...c, x: c.x - dx, y: c.y - dy }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const pointers = useRef(new Map<number, Point>());
  const dragged = useRef(false);

  const onPointerDown = (e: PointerEvent) => {
    if (e.button === 0) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };
  const onPointerMove = (e: PointerEvent) => {
    const from = pointers.current.get(e.pointerId);
    const to = { x: e.clientX, y: e.clientY };
    if (!from || (!dragged.current && distance(from, to) < CLICK)) return;
    dragged.current = true;
    ref.current!.setPointerCapture(e.pointerId);
    const other = [...pointers.current].find(([id]) => id !== e.pointerId)?.[1];
    pointers.current.set(e.pointerId, to);
    move((c) => {
      // Two fingers share the move, and what's between them stays between them.
      const share = other ? 2 : 1;
      const moved = { ...c, x: c.x + (to.x - from.x) / share, y: c.y + (to.y - from.y) / share };
      if (!other) return moved;
      return zoomAt(moved, distance(to, other) / Math.max(1, distance(from, other)), (to.x + other.x) / 2, (to.y + other.y) / 2);
    });
  };
  const onPointerEnd = (e: PointerEvent) => {
    pointers.current.delete(e.pointerId);
    // After the click that ends a drag, which must not open a node.
    if (!pointers.current.size) setTimeout(() => (dragged.current = false));
  };

  /** Tab can reach a node that is off screen. */
  const onFocus = (e: FocusEvent) => {
    const key = e.target.closest<HTMLElement>("[data-node]")?.dataset.node;
    const node = key === "host" ? layout.host : layout.nodes.find((n) => String(n.id) === key);
    if (!node || !size || !e.target.matches(":focus-visible")) return;
    const next = reveal(cam, node, size, { ...free, right });
    if (next.x !== cam.x || next.y !== cam.y) move(() => next, true);
  };

  const zoom = (factor: number) =>
    size && move((c) => zoomAt(c, factor, (PAD.left + size.w - right) / 2, (free.top + size.h - PAD.bottom) / 2), true);
  const fitAll = () => {
    if (!size) return;
    fitted.current = !selected;
    setState({ cam: fit(layout, size, { ...free, right }), glide: true });
  };

  return (
    <>
      <div
        ref={ref}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onClickCapture={(e) => {
          if (!dragged.current) return;
          e.preventDefault();
          e.stopPropagation();
        }}
        onFocus={onFocus}
        // `clip`, because the browser scrolls a hidden overflow to what gets focus.
        className="fixed inset-0 cursor-grab touch-none overflow-clip select-none active:cursor-grabbing"
      >
        <div
          className={cn(
            "absolute top-0 left-0 origin-top-left",
            glide && "duration-300 motion-safe:transition-transform",
            // Shifts the drawn map instead of drawing it again. Not always, because it blurs text after zooming.
            moving && "will-change-transform",
          )}
          style={{ width: layout.w, height: layout.h, transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.z})` }}
        >
          <div aria-hidden className="map-dots absolute -inset-[3000px]" />
          {children}
        </div>
      </div>
      <Glass render={<div role="group" aria-label="Zoom" />} className="fixed bottom-5 left-5 z-20 flex rounded-full p-1">
        <Button variant="ghost" size="icon" aria-label="Zoom out" onClick={() => zoom(1 / STEP)}>
          <Minus aria-hidden className="size-5" />
        </Button>
        <Button variant="ghost" className="px-4" onClick={fitAll}>
          Fit
        </Button>
        <Button variant="ghost" size="icon" aria-label="Zoom in" onClick={() => zoom(STEP)}>
          <Plus aria-hidden className="size-5" />
        </Button>
      </Glass>
    </>
  );
}
