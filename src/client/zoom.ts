// Zooming and panning for a board. It changes only the SVG's viewBox, so the map stays sharp and the board can be redrawn at any time.
import { h } from "./dom";

const MAX = 6, STEP = 1.4;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** `canPan` says whether a press here may move the view, so the editor can keep dragging tiles. With `scrolls`, the wheel moves a zoomed map. */
export function zoomer(host: HTMLElement, canPan: (e: PointerEvent) => boolean = () => true, scrolls = false) {
  let k = 1, cx = 0.5, cy = 0.5, box = [0, 0, 1, 1], name = "", panned = false, pinch = 0;
  const map = () => host.querySelector<SVGSVGElement>("svg.board");
  const button = (label: string, title: string, go: () => void) => h("button", { type: "button", title, "aria-label": title, onclick: go }, label) as HTMLButtonElement;
  const out = button("−", "Zoom out", () => zoom(1 / STEP)), inn = button("+", "Zoom in", () => zoom(STEP)), reset = button("Fit", "Show the whole map", () => { k = 1; apply(); });
  const controls = h("div", { class: "zoom", role: "group", "aria-label": "Map zoom", title: "Ctrl + scroll or pinch also zooms. Drag to move around." }, out, inn, reset);

  function apply() {
    const half = 0.5 / k;
    cx = clamp(cx, half, 1 - half); cy = clamp(cy, half, 1 - half);
    map()?.setAttribute("viewBox", [box[0] + (cx - half) * box[2], box[1] + (cy - half) * box[3], box[2] / k, box[3] / k].join(" "));
    host.classList.toggle("zoomed", k > 1);
    out.disabled = reset.disabled = k <= 1; inn.disabled = k >= MAX;
  }
  /** Zooms while keeping the point under the cursor in place. */
  function zoom(by: number, at?: { clientX: number; clientY: number }) {
    const el = map(), next = clamp(k * by, 1, MAX);
    if (!el) return;
    let u = cx, v = cy;
    if (at) { const p = new DOMPoint(at.clientX, at.clientY).matrixTransform(el.getScreenCTM()!.inverse()); u = (p.x - box[0]) / box[2]; v = (p.y - box[1]) / box[3]; }
    cx = u + ((cx - u) * k) / next; cy = v + ((cy - v) * k) / next; k = next;
    apply();
  }

  host.addEventListener("wheel", (e) => {
    if (!e.ctrlKey && !e.metaKey) {
      const scale = map()?.getScreenCTM()?.a;
      if (!scrolls || k <= 1 || !scale) return;
      e.preventDefault();
      const [dx, dy] = e.shiftKey && !e.deltaX ? [e.deltaY, 0] : [e.deltaX, e.deltaY];
      cx += dx / scale / box[2]; cy += dy / scale / box[3];
      return apply();
    }
    e.preventDefault(); zoom(Math.exp(-clamp(e.deltaY, -60, 60) * 0.008), e); }, { passive: false });
  host.addEventListener("pointerdown", (e) => {
    panned = false;
    if (k <= 1 || e.button || !canPan(e)) return;
    let x = e.clientX, y = e.clientY;
    const move = (m: PointerEvent) => {
      const el = map();
      if (!el || pinch || m.pointerId !== e.pointerId || (!panned && Math.hypot(m.clientX - x, m.clientY - y) < 5)) return;
      panned = true;
      const scale = el.getScreenCTM()!.a;
      cx -= (m.clientX - x) / scale / box[2]; cy -= (m.clientY - y) / scale / box[3]; x = m.clientX; y = m.clientY;
      apply();
    };
    const up = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); removeEventListener("pointercancel", up); };
    addEventListener("pointermove", move); addEventListener("pointerup", up); addEventListener("pointercancel", up);
  });
  host.addEventListener("click", (e) => { if (panned) { e.stopPropagation(); panned = false; } }, true); // letting go after a drag isn't a click
  const spread = (e: TouchEvent) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
  host.addEventListener("touchstart", (e) => { pinch = e.touches.length === 2 ? spread(e) : 0; }, { passive: true });
  host.addEventListener("touchmove", (e) => {
    if (e.touches.length !== 2 || !pinch) return;
    e.preventDefault();
    const now = spread(e), [a, b] = [e.touches[0], e.touches[1]];
    zoom(now / pinch, { clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 });
    pinch = now; panned = true;
  }, { passive: false });
  host.addEventListener("touchend", () => { pinch = 0; });

  return {
    controls,
    /** Call after the board is redrawn. A different map starts zoomed out. */
    update(map_: string, viewBox: string) { if (map_ !== name) { name = map_; k = 1; } box = viewBox.split(" ").map(Number); apply(); },
  };
}
