import { FLANKS, LINES, type Line, type Pack, type PublicState, type Side, type Terrain, type TileDef } from "../engine/types";
import { LINE_NAME, byId, cap, currentHero, scenarioOf, battleStrength } from "../engine/rules";
import { slotsOf } from "../engine/lines";
import { h, svg } from "./dom";
import { sideName as nameOfSide } from "./view";

// The board is one SVG. Tiles are polygons placed by their center and turned freely, like the pieces on a table.
export type Pt = [number, number];
export const UNIT_X = 360, UNIT_Y = 230; // board pixels per 1 of a tile's x and y
const BATTLE: Pt[] = [[-146, -131], [146, -131], [170, 0], [146, 131], [-146, 131], [-170, 0]];
const TRAPEZOID: Pt[] = [[-101, -64], [101, -64], [84, 64], [-84, 64]];
const HEXAGON: Pt[] = [[-62, -64], [62, -64], [100, 0], [62, 64], [-62, 64], [-100, 0]];
const TERRAIN: Record<Terrain, string> = { field: "#34472f", forest: "#1f4030", rock: "#454549", water: "#27485a", road: "#4b4331", ruin: "#41394a" };
const ICON: Record<Line, string> = {
  infantry: "M-9-8L-4-5H4L9-8V8L4 5H-4L-9 8Z", missile: "M-11 0L-5-8H9L5 0L9 8H-5Z", mounted: "M-10 0L-5-8H5L10 0L5 8H-5Z",
};

export const outline = (t: TileDef) => (t.kind === "battle" ? BATTLE : t.shape === "hexagon" ? HEXAGON : TRAPEZOID);
export const center = (t: TileDef): Pt => [t.x * UNIT_X, t.y * UNIT_Y];
export function corners(t: TileDef): Pt[] {
  const a = ((t.rotate ?? 0) * Math.PI) / 180, [cx, cy] = center(t);
  return outline(t).map(([x, y]) => [cx + x * Math.cos(a) - y * Math.sin(a), cy + x * Math.sin(a) + y * Math.cos(a)]);
}
/** Where the straight line from this tile's center toward a point crosses its edge. */
function edgeToward(t: TileDef, [tx, ty]: Pt): Pt {
  const [cx, cy] = center(t), dx = tx - cx, dy = ty - cy, c = corners(t);
  for (let i = 0; i < c.length; i++) {
    const [x1, y1] = c[i], [x2, y2] = c[(i + 1) % c.length], ex = x2 - x1, ey = y2 - y1, d = dx * ey - dy * ex;
    if (!d) continue;
    const k = ((x1 - cx) * ey - (y1 - cy) * ex) / d, u = ((x1 - cx) * dy - (y1 - cy) * dx) / d;
    if (k > 0 && u >= 0 && u <= 1) return [cx + dx * k, cy + dy * k];
  }
  return [cx, cy];
}
const text = (s: string, x: number, y: number, cls = "", props: Record<string, string | number> = {}) => {
  const el = svg("text", { x, y, class: cls, ...props });
  el.textContent = s;
  return el;
};
/** Flank tokens with a label. A flank without one is known by its tile. */
const flankName = (k: string) => ((FLANKS as readonly string[]).includes(k) ? `${k.replace("-", " ")} flank` : "");
const upright = (deg: number) => (deg > 90 ? deg - 180 : deg < -90 ? deg + 180 : deg);
const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function board(p: Pack, s: PublicState, selected: string | null, reach: Set<string>, onSelect: (id: string) => void, changed: Set<string>, edit: { viewBox?: string; over?: SVGElement[] } = {}): HTMLElement {
  const sc = scenarioOf(p, s);
  const sideName = (x: Side) => nameOfSide(p, x);

  const lineRow = (t: TileDef, side: Side, line: Line, y: number): SVGElement[] => {
    const st = byId(s.tiles, t.id), l = st.lines![side][line], cap = s.rules.lineCapacity;
    const step = Math.min(38, 226 / cap), gap = cap > 3 ? 12 : 0, size = Math.min(1, step / 24);
    const at = (i: number) => (i - (cap - 1) / 2) * step + (i < cap / 2 ? -gap / 2 : gap / 2);
    const spaces = slotsOf(s.rules, l), kind = { "": "empty", r: "ready", R: "ready", s: "shaken", S: "shaken", f: "" };
    const slots = spaces.flatMap((k, i) => k === "f" ? [] : [
      svg("g", { transform: `translate(${at(i)} ${y}) scale(${size})`, class: `unit ${side} ${kind[k]}` },
        svg("path", { d: ICON[line] }), ...(k === "R" || k === "S" ? [svg("path", { d: "M-12 11H12", class: "barricade" })] : []))]);
    // Draw each burning stretch as one token.
    const fires: SVGElement[] = [], n = s.rules.fireSpaces;
    for (let i = 0; i < cap; i += n) if (spaces[i] === "f") {
      const x0 = at(i) - step / 2 + 2, x1 = at(Math.min(cap, i + n) - 1) + step / 2 - 2;
      fires.push(svg("rect", { x: x0, y: y - 8, width: x1 - x0, height: 16, rx: 8, class: "fire" }), text("Fire", (x0 + x1) / 2, y + 4, "fire-label"));
    }
    return [...slots, ...fires,
      text(String(battleStrength(s, st, side, line)), -138, y + 4, `count ${side}`),
      ...(l.tactic ? [text(`+${l.tactic}`, 139, y + 4, "tactic")] : [])];
  };
  const summary = (t: TileDef): string => {
    const st = byId(s.tiles, t.id);
    const parts = [t.name, st.controlled ? `Held by ${sideName(st.controlled)}` : "", s.activeFlank === t.id && !st.controlled ? "Active flank" : "", st.stop ? "Stop" : "", st.wilderness ? "Wilderness" : "",
      ...st.champions.map((c) => `Champion: ${byId(p.champions, c).name}`), st.warEngine ? `War engine: ${byId(p.warEngines ?? [], st.warEngine).name}, ${st.champions.length ? "crewed" : "not crewed"}` : "", ...s.heroes.filter((x) => x.tile === t.id).map((x) => `${x.name} is here`)];
    if (st.lines && !st.controlled) for (const side of ["alliance", "enemy"] as Side[]) for (const l of LINES) {
      const n = st.lines[side][l];
      parts.push(`${sideName(side)} ${LINE_NAME[l]}: ${n.ready} ready, ${n.shaken} shaken${n.barricade ? `, ${n.barricade} barricades` : ""}${n.tactic ? `, ${n.tactic} tactic tokens` : ""}${n.fire ? ", on fire" : ""}`);
    }
    return parts.filter(Boolean).join(". ");
  };

  const pawns: SVGElement[] = []; // drawn last, so no piece covers a hero
  const tile = (t: TileDef): SVGElement => {
    const st = byId(s.tiles, t.id), battle = t.kind === "battle", active = s.activeFlank === t.id && !st.controlled;
    const inside: SVGElement[] = [];
    const marks = cap([...(st.tokens ?? []).map(flankName), active && "active flank", st.stop && "stop", st.wilderness && "wilderness"].filter(Boolean).join(", "));
    if (battle) {
      if (st.controlled) inside.push(text(t.name, 0, -14, "title big"), text(`Held by ${sideName(st.controlled)}`, 0, 14, `held ${st.controlled}`));
      else {
        for (const side of ["enemy", "alliance"] as Side[]) {
          const names = st.commanders.filter((c) => byId(p.commanders, c.id).side === side);
          names.forEach((c, i) => inside.push(text(short(byId(p.commanders, c.id).name, 28 / names.length), (i - (names.length - 1) / 2) * (260 / names.length), side === "enemy" ? -111 : 107, `commander ${side}${c.ready ? "" : " off"}`)));
        }
        (["mounted", "missile", "infantry"] as Line[]).forEach((l, i) => inside.push(...lineRow(t, "enemy", l, -90 + i * 25)));
        LINES.forEach((l, i) => inside.push(...lineRow(t, "alliance", l, 34 + i * 25)));
        inside.push(text(t.name, 0, marks ? -6 : 3, "title"));
      }
      if (marks) inside.push(text(marks, 0, st.controlled ? 38 : 11, "mark"));
    } else {
      const rows: SVGElement[] = [text(short(t.name, 22), 0, -38, "title")];
      if (marks) rows.push(text(marks, 0, -22, "mark"));
      let y = marks ? -5 : -17;
      for (const id of st.champions) {
        const c = byId(p.champions, id);
        rows.push(svg("rect", { x: -78, y: y - 13, width: 156, height: 19, rx: 9.5, class: "champion" }), text(`${short(c.name, 17)} ${c.difficulty} ${c.ability.toUpperCase()}`, 0, y + 1, "champion-label"));
        y += 20;
      }
      if (st.warEngine) { rows.push(text(short(`${byId(p.warEngines ?? [], st.warEngine).name} (${st.champions.length ? "crewed" : "not crewed"})`, 27), 0, y, "note engine")); y += 15; }
      if (t.power) { rows.push(text(short(`${t.power.name}, ${t.power.cost} ${t.power.ability.toUpperCase()}`, 27), 0, y, "note")); y += 15; }
      for (const o of t.objectives ?? []) { rows.push(text(short(st.done.includes(o.id) ? `${o.name} (done)` : `${o.name}, ${o.difficulty} ${o.ability.toUpperCase()}`, 27), 0, y, "note")); y += 15; }
      inside.push(...rows);
    }
    // Nametags are as wide as the name. They wrap into rows that stack up from the tile's lower edge.
    const here = s.heroes.filter((x) => x.tile === t.id).map((hero) => ({ hero, w: hero.name.length * 7.4 + 20 })), rows: (typeof here)[] = [];
    for (const x of here) {
      const row = rows[rows.length - 1];
      if (row && row.reduce((n, y) => n + y.w + 4, x.w) <= (battle ? 330 : 200)) row.push(x); else rows.push([x]);
    }
    rows.forEach((row, r) => {
      let left = -row.reduce((n, x) => n + x.w + 4, -4) / 2;
      for (const { hero, w } of row) {
        pawns.push(svg("g", { transform: `translate(${center(t).join(" ")}) rotate(${upright(t.rotate ?? 0)}) translate(${left + w / 2} ${(battle ? 128 : 54) - (rows.length - 1 - r) * 25})`, class: `pawn${hero === currentHero(s) ? " now" : ""}` },
          svg("rect", { x: -w / 2, y: -11.5, width: w, height: 23, rx: 11.5 }), text(hero.name, 0, 4.5)));
        left += w + 4;
      }
    });

    const turned = t.rotate ?? 0;
    const g = svg("g", {
      class: `tile ${t.kind}${active ? " active" : ""}${reach.has(t.id) ? " reach" : ""}${selected === t.id ? " selected" : ""}${changed.has(t.id) ? " changed" : ""}`,
      transform: `translate(${center(t).join(" ")}) rotate(${turned})`, "data-tile": t.id, role: "button", tabindex: 0, "aria-pressed": String(selected === t.id), "aria-label": summary(t),
    }, svg("polygon", { points: outline(t).map((c) => c.join(",")).join(" "), fill: TERRAIN[t.terrain ?? "field"], class: "piece" }),
      svg("g", Math.abs(turned) > 90 ? { transform: "rotate(180)" } : {}, ...inside)); // keep words upright on flipped tiles
    g.addEventListener("click", () => onSelect(t.id));
    g.addEventListener("keydown", (e) => { const k = (e as KeyboardEvent).key; if (k === "Enter" || k === " ") { e.preventDefault(); onSelect(t.id); } });
    return g;
  };

  // Crossings mark where heroes can move between pieces: chevrons for roads, dots for other paths.
  const links: SVGElement[] = [], crossings: SVGElement[] = [];
  for (const e of sc.paths) {
    const a = byId(sc.tiles, e.a), b = byId(sc.tiles, e.b), p1 = edgeToward(a, center(b)), p2 = edgeToward(b, center(a));
    const angle = (Math.atan2(center(b)[1] - center(a)[1], center(b)[0] - center(a)[0]) * 180) / Math.PI;
    links.push(svg("line", { x1: p1[0], y1: p1[1], x2: p2[0], y2: p2[1], class: e.road ? "link road" : "link" }));
    crossings.push(svg("g", { transform: `translate(${(p1[0] + p2[0]) / 2} ${(p1[1] + p2[1]) / 2}) rotate(${angle})`, class: e.enemySide ? "crossing shut" : e.road ? "crossing road" : "crossing" },
      ...(e.enemySide ? [svg("path", { d: "M-6-6L6 6M6-6L-6 6" })] : e.road ? [svg("path", { d: "M-6-7L-12 0L-6 7M6-7L12 0L6 7" })] : [-8, 0, 8].map((x) => svg("circle", { cx: x, cy: 0, r: 2.6 })))));
  }

  const all = sc.tiles.flatMap(corners), xs = all.map((c) => c[0]), ys = all.map((c) => c[1]), pad = 14;
  const x = Math.min(...xs) - pad, y = Math.min(...ys) - pad, w = Math.max(...xs) + pad - x, hgt = Math.max(...ys) + pad - y;
  const root = svg("svg", { class: "board", viewBox: edit.viewBox ?? `${x} ${y} ${w} ${hgt}`, role: "group", "aria-label": `${sc.name} map`, style: `min-width:${Math.round(w * 0.82)}px;max-width:${Math.round(w * 1.25)}px` },
    ...links, ...sc.tiles.map(tile), ...crossings, ...pawns, ...(edit.over ?? []));
  return h("div", {}, root);
}
