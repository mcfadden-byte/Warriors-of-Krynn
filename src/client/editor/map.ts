// The map: drag, turn, snap and connect tiles, with an inspector for whatever is selected.
import { LINES, TERRAINS, type Line, type LineState, type PublicState, type Side, type TileDef } from "../../engine/types";
import { initialTiles } from "../../engine/engine";
import { LINE_NAME, championsOf, rulesFor, startTiles } from "../../engine/rules";
import { BRUSHES, paint, type Brush } from "../../engine/lines";
import { counter, lineSpaces } from "../cards";
import { UNIT_X, UNIT_Y, board, center, corners, type Pt } from "../board";
import { h, svg, type Child } from "../dom";
import { zoomer } from "../zoom";
import { cardText, choices, condition, effectList, sideName } from "./effects";
import { btn, check, fields, many, num, pick, rowTools, section, select, text, watch, type Obj } from "./fields";
import { commit, newId, render, scenario, slug, store, toast } from "./store";

type Tool = "move" | "path" | "road" | "view";
const view = { tool: "move" as Tool, snap: true, from: null as string | null, dragging: false, box: "" };
const host = h("div", { class: "map-host" });
const zoom = zoomer(host, (e) => view.tool === "view" || !(e.target as Element).closest("[data-tile], [data-turn]"), true); // other tools drag tiles, so only the space around them moves the view
const round = (n: number, d = 3) => Number(n.toFixed(d));
const find = (id: string | null) => scenario().tiles.find((t) => t.id === id);

// ---------- Geometry ----------
interface Edge { mid: Pt; out: number; len: number; dir: Pt }
const edges = (t: TileDef): Edge[] => { const c = corners(t); return c.map((p, i) => { const q = c[(i + 1) % c.length], dx = q[0] - p[0], dy = q[1] - p[1], len = Math.hypot(dx, dy); return { mid: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], out: Math.atan2(-dx, dy), len, dir: [dx / len, dy / len] }; }); };
const turn = (a: number) => Math.atan2(Math.sin(a), Math.cos(a)); // into -180..180 degrees
const setCenter = (t: TileDef, [x, y]: Pt) => { t.x = round(x / UNIT_X); t.y = round(y / UNIT_Y); };
/** Turns and slides a tile so its nearest edge lies flush against another tile's. Returns that tile. */
function snap(t: TileDef): TileDef | null {
  let best: { a: number; b: Edge; to: TileDef; turn: number; d: number } | null = null;
  const mine = edges(t);
  for (const o of scenario().tiles) if (o !== t) for (const b of edges(o)) mine.forEach((a, i) => {
    const bend = turn(b.out + Math.PI - a.out), dx = a.mid[0] - b.mid[0], dy = a.mid[1] - b.mid[1];
    const away = Math.abs(dx * Math.cos(b.out) + dy * Math.sin(b.out)), along = Math.abs(dx * b.dir[0] + dy * b.dir[1]);
    if (Math.abs(bend) > 0.75 || away > 62 || along > (a.len + b.len) * 0.32) return;
    const d = away + along * 0.4 + Math.abs(bend) * 40;
    if (!best || d < best.d) best = { a: i, b, to: o, turn: bend, d };
  });
  if (!best) return null;
  const { a, b, to, turn: bend } = best as { a: number; b: Edge; to: TileDef; turn: number };
  t.rotate = round(((t.rotate ?? 0) + (bend * 180) / Math.PI + 540) % 360 - 180, 1);
  const e = edges(t)[a], [cx, cy] = center(t), along = (e.mid[0] - b.mid[0]) * b.dir[0] + (e.mid[1] - b.mid[1]) * b.dir[1];
  const keep = Math.abs(along) < 22 ? 0 : along; // near the middle, line up exactly
  const goal: Pt = [b.mid[0] + b.dir[0] * keep + Math.cos(b.out) * 2, b.mid[1] + b.dir[1] * keep + Math.sin(b.out) * 2];
  setCenter(t, [cx + goal[0] - e.mid[0], cy + goal[1] - e.mid[1]]);
  return to;
}
/** Positions can't be negative, so shift the whole map if a tile was dragged past the corner. */
function normalize() {
  const ts = scenario().tiles, x = Math.min(...ts.map((t) => t.x)), y = Math.min(...ts.map((t) => t.y));
  if (ts.length) for (const t of ts) { t.x = round(t.x - x); t.y = round(t.y - y); }
}

// ---------- Drawing ----------
function preview(): PublicState {
  const sc = scenario(), rules = rulesFor(store.pack, sc);
  return { scenario: sc.id, rules, heroes: [], tiles: initialTiles(sc, rules), activeFlank: sc.activeFlank, keyMoment: 0, flags: {}, fired: [], round: 1, turn: { index: 0, phase: "event", actions: 0, event: null }, battle: null, roll: null, stack: [], prompt: null, log: [], over: null };
}
function drawMap() {
  const sc = scenario();
  if (!view.dragging) {
    const all = sc.tiles.flatMap(corners), xs = all.map((c) => c[0]), ys = all.map((c) => c[1]), m = 70;
    view.box = all.length ? `${Math.min(...xs) - m} ${Math.min(...ys) - m} ${Math.max(...xs) - Math.min(...xs) + 2 * m} ${Math.max(...ys) - Math.min(...ys) + 2 * m}` : "0 0 800 500";
  }
  const over: SVGElement[] = [], sel = find(store.tile);
  for (const id of startTiles(sc)) { const t = find(id); if (t) { const a = ((t.rotate ?? 0) * Math.PI) / 180, d = t.battle ? 116 : 46, [x, y] = center(t); const label = svg("text", { x: x - Math.sin(a) * d, y: y + Math.cos(a) * d, class: "start-mark" }); label.textContent = "Start"; over.push(label); } }
  if (sel && view.tool === "move") {
    const [x, y] = center(sel), a = ((sel.rotate ?? 0) * Math.PI) / 180, d = sel.battle ? 165 : 98, hx = x + Math.sin(a) * d, hy = y - Math.cos(a) * d;
    over.push(svg("line", { x1: x + Math.sin(a) * (d - 34), y1: y - Math.cos(a) * (d - 34), x2: hx, y2: hy, class: "turn-line" }), svg("circle", { cx: hx, cy: hy, r: 13, class: "turn-handle", "data-turn": "1" }));
  }
  try {
    const el = board(store.pack, preview(), view.from ?? store.tile, new Set(view.from ? sc.tiles.filter((t) => t.id !== view.from).map((t) => t.id) : []), () => {}, new Set(), { viewBox: view.box, over });
    host.replaceChildren(el);
    zoom.update(sc.id, view.box);
  } catch (e) { host.replaceChildren(h("p", { class: "panel" }, `The map can't be drawn until a problem is fixed: ${(e as Error).message}`)); }
}
function point(e: PointerEvent): Pt {
  const el = host.querySelector("svg.board") as SVGSVGElement, p = new DOMPoint(e.clientX, e.clientY).matrixTransform(el.getScreenCTM()!.inverse());
  return [p.x, p.y];
}
function link(a: string, b: string, road: boolean) {
  const sc = scenario(), at = sc.paths.findIndex((e) => (e.a === a && e.b === b) || (e.a === b && e.b === a)), old = sc.paths[at];
  if (old && !!old.road === road) sc.paths.splice(at, 1); // the same tool again disconnects
  else if (old) { if (road) old.road = true; else delete old.road; }
  else sc.paths.push({ a, b, ...(road ? { road: true } : {}) });
}
function tap(id: string) {
  if (view.tool === "move") { store.tile = id; return render(); }
  if (!view.from) { view.from = id; return drawMap(); }
  if (view.from !== id) { link(view.from, id, view.tool === "road"); commit(); }
  view.from = null;
  render();
}
host.addEventListener("pointerdown", (e) => {
  if (view.tool === "view") return;
  const target = e.target as Element, id = target.closest<SVGElement>("[data-tile]")?.dataset.tile, turning = target.hasAttribute("data-turn"), t = find(turning ? store.tile : id ?? null);
  if (!t) { if (view.from) { view.from = null; drawMap(); } else if (store.tile && target.closest("svg")) { store.tile = null; render(); } return; }
  e.preventDefault();
  if (view.tool !== "move") return tap(t.id);
  const [px, py] = point(e), [cx, cy] = center(t), sx = e.clientX, sy = e.clientY;
  let moved = false;
  const move = (m: PointerEvent) => {
    if (!moved && Math.hypot(m.clientX - sx, m.clientY - sy) < 4) return;
    moved = view.dragging = true;
    store.tile = t.id;
    const [x, y] = point(m);
    if (turning) { const deg = (Math.atan2(x - cx, cy - y) * 180) / Math.PI; t.rotate = round(m.shiftKey ? Math.round(deg / 15) * 15 : deg, 1); }
    else setCenter(t, [cx + x - px, cy + y - py]);
    drawMap();
  };
  const up = () => {
    removeEventListener("pointermove", move); removeEventListener("pointerup", up); removeEventListener("pointercancel", up);
    view.dragging = false;
    if (!moved) return turning ? undefined : tap(t.id);
    const to = !turning && view.snap ? snap(t) : null;
    if (to && !scenario().paths.some((p) => (p.a === t.id && p.b === to.id) || (p.b === t.id && p.a === to.id))) { scenario().paths.push({ a: t.id, b: to.id }); toast(`${t.name} now touches ${to.name}, so they are connected.`); }
    normalize();
    commit();
  };
  addEventListener("pointermove", move); addEventListener("pointerup", up); addEventListener("pointercancel", up);
});
host.addEventListener("keydown", (e) => {
  const t = find((e.target as Element).closest<SVGElement>("[data-tile]")?.dataset.tile ?? null);
  if (!t) return;
  const step = { ArrowLeft: [-6, 0], ArrowRight: [6, 0], ArrowUp: [0, -6], ArrowDown: [0, 6] }[e.key];
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); return tap(t.id); }
  if (step) { const [x, y] = center(t); setCenter(t, [x + step[0], y + step[1]]); }
  else if (e.key === "[" || e.key === "]") t.rotate = round((t.rotate ?? 0) + (e.key === "]" ? 5 : -5), 1);
  else return;
  e.preventDefault();
  store.tile = t.id;
  normalize(); commit();
});

// ---------- Changing the set of tiles ----------
function addTile(kind: TileDef["kind"], from?: TileDef) {
  const sc = scenario(), right = sc.tiles.length ? Math.max(...sc.tiles.flatMap(corners).map((c) => c[0])) : 0;
  const name = from ? `${from.name} copy` : kind === "battle" ? "New flank" : "New place";
  const t: TileDef = from ? structuredClone(from) : { id: "", name, kind, x: 0, y: 0, terrain: "field", ...(kind === "battle" ? { battle: { alliance: { infantry: { ready: 4 }, missile: { ready: 3 }, mounted: { ready: 2 } }, enemy: { infantry: { ready: 4 }, missile: { ready: 3 }, mounted: { ready: 2 } }, commanders: [], neighbors: [] } } : {}) };
  t.id = newId(name, sc.tiles); t.name = name;
  setCenter(t, [right + (kind === "battle" ? 190 : 120), sc.tiles.length ? Math.min(...sc.tiles.map((o) => o.y)) * UNIT_Y : 0]);
  sc.tiles.push(t);
  store.tile = t.id;
  normalize(); commit();
}
function removeTile(t: TileDef) {
  const sc = scenario();
  if (sc.tiles.length === 1) return toast("A map needs at least one tile.");
  sc.tiles = sc.tiles.filter((x) => x !== t);
  sc.paths = sc.paths.filter((p) => p.a !== t.id && p.b !== t.id);
  for (const o of sc.tiles) if (o.battle) o.battle.neighbors = o.battle.neighbors.filter((x) => x !== t.id);
  const starts = startTiles(sc).filter((x) => x !== t.id);
  setStarts(starts.length ? starts : [sc.tiles[0].id]);
  if (sc.activeFlank === t.id) sc.activeFlank = sc.tiles.find((x) => x.battle)?.id ?? sc.activeFlank;
  store.tile = null;
  normalize(); commit();
}
export function setStarts(ids: string[]) { scenario().start = ids.length === 1 ? ids[0] : ids; }

// ---------- Units ----------
const BRUSH: Record<Brush, string> = { ready: "Ready", shaken: "Shaken", barricade: "Barricade", fire: "Fire", clear: "Clear" };
let brush: Brush = "ready";
/** Every line of a flank, space by space, as on the board. */
function unitBoard(t: TileDef): Child {
  const r = rulesFor(store.pack, scenario()), state = initialTiles(scenario(), r).find((x) => x.id === t.id)!.lines!;
  const save = (side: Side, line: Line, l: LineState) => {
    const all = t.battle![side], n = { ready: l.ready, shaken: l.shaken, barricade: l.barricade, tactic: l.tactic, fire: l.fire };
    if (Object.values(n).some(Boolean)) all[line] = { ...Object.fromEntries(Object.entries(n).filter(([, k]) => k)), slots: l.slots }; else delete all[line];
    commit();
  };
  return h("div", { class: "unit-board" },
    h("div", { class: "row tight", role: "group", "aria-label": "What to place" }, BRUSHES.map((b) => btn(BRUSH[b], () => { brush = b; render(); }, { class: `tiny${b === brush ? " on" : ""}`, "aria-pressed": String(b === brush) }))),
    (["enemy", "alliance"] as Side[]).map((side) => h("div", { class: "unit-side" }, h("h4", { class: `${side}-text` }, sideName(side)), (side === "enemy" ? [...LINES].reverse() : LINES).map((line) => {
      const l = state[side][line], name = `${sideName(side)} ${LINE_NAME[line]}`, tactic = (by: number) => { l.tactic += by; save(side, line, l); };
      return h("div", { class: "unit-line" }, h("span", { class: "small muted" }, LINE_NAME[line]), lineSpaces(r, l, side, line, (i) => ({ name, key: `u-${side}-${line}-${i}`, onclick: () => { paint(r, l, i, brush); save(side, line, l); } })),
        counter(`tactic-${side}-${line}`, "", `tactic tokens, ${name}`, l.tactic, (n) => tactic(n - l.tactic), l.ready + l.shaken ? 20 : 0));
    }))), h("p", { class: "hint" }, "The number beside each line is its tactic tokens."));
}

// ---------- Inspector ----------
function inspector(t: TileDef): Child {
  const sc = scenario(), others = sc.tiles.filter((o) => o !== t), starts = startTiles(sc);
  const linkOf = (o: TileDef) => { const p = sc.paths.find((e) => (e.a === t.id && e.b === o.id) || (e.b === t.id && e.a === o.id)); return p ? `${p.road ? "road" : "path"}${p.enemySide ? "-enemy" : ""}` : "none"; };
  const champions = championsOf(t);
  const setChampions = (xs: string[]) => { if (xs.length) t.champion = xs; else delete t.champion; commit(); };
  return [
    h("div", { class: "nest-head" }, h("h2", {}, t.battle ? "Battle tile" : "Adventure tile"), h("div", { class: "tools" }, btn("Duplicate", () => addTile(t.kind, t), { class: "tiny" }), btn("Delete", () => removeTile(t), { class: "tiny" }))),
    fields(text(t, "name", "Name"), pick(t, "terrain", "Terrain", TERRAINS.map((x) => [x, x.replace(/^./, (c) => c.toUpperCase())] as const)),
      t.battle && pick(t, "flank", "Flank token", choices.flank(), { none: "None" }),
      h("label", { class: "field" }, h("span", {}, "Tags"), h("input", { "data-key": "tags", value: (t.tags ?? []).join(", "), placeholder: "woods, rendezvous", onchange: (e: Event) => { const tags = (e.target as HTMLInputElement).value.split(",").map(slug).filter(Boolean); if (tags.length) t.tags = tags; else delete t.tags; commit(); } }), h("span", { class: "hint" }, "Names that cards can use to find this tile")),
      !t.battle && pick(t, "shape", "Shape", [["hexagon", "Hexagon"]], { none: "Trapezoid" }), num(t, "rotate", "Turn (degrees)", -180, 180, { zero: true, step: 1 })),
    h("div", { class: "checks" }, h("label", { class: "check" }, h("input", { type: "checkbox", "data-key": "start-here", checked: starts.includes(t.id), onchange: (e: Event) => {
      const next = (e.target as HTMLInputElement).checked ? [...starts, t.id] : starts.filter((x) => x !== t.id);
      if (!next.length) { toast("Heroes need at least one starting tile."); return render(); }
      setStarts(next); commit();
    } }), h("span", {}, "Heroes may start here")),
      check(t, "stop", "Stop: movement ends here", { then: () => delete t.wilderness }), check(t, "wilderness", "Wilderness", { then: () => delete t.stop })),

    t.battle && section("Units", "Pick what to place, then click the spaces. Click again to clear one. A fire covers half a line.", unitBoard(t)),
    t.battle && section("Commanders", null, many(t.battle.commanders, [...choices.commander("alliance"), ...choices.commander("enemy")], (v) => { t.battle!.commanders = v as string[]; })),
    t.battle && section("Adjacent flanks", "When this flank falls, its flank token and one unit of each type from the winners go to one of these.", many(t.battle.neighbors, others.filter((o) => o.battle).map((o) => [o.id, o.name] as const), (v) => { t.battle!.neighbors = v as string[]; })),

    !t.battle && section("Encounter", "Heroes pay actions to use this. Matching cards and mastery lower the cost.",
      t.power ? [fields(text(t.power, "name", "Name"), pick(t.power, "ability", "Ability", choices.ability()), num(t.power, "cost", "Cost in actions", 1, 10), cardText(t.power, () => t.power!.effects)), effectList(t.power.effects), btn("Remove the encounter", () => { delete t.power; commit(); }, { class: "tiny" })]
        : btn("Add an encounter", () => { t.power = { name: "New encounter", text: "", ability: "wis", cost: 3, effects: [] }; commit(); })),
    section("Objectives", "Tasks tied to the scenario: a fight against a difficulty, or a task that costs actions.",
      (t.objectives ?? []).map((o: Obj, i) => h("div", { class: "nest" }, h("div", { class: "nest-head" }, h("strong", {}, o.name), rowTools(t.objectives!, i, "objective")),
        fields(text(o, "name", "Name"), pick(o, "kind", "Kind", [["examine", "Task (costs actions)"], ["conflict", "Fight (roll dice)"]]), pick(o, "ability", "Ability", choices.ability()), num(o, "difficulty", o.kind === "conflict" ? "Hits needed" : "Cost in actions", 1, 20), cardText(o, () => o.effects)),
        check(o, "repeatable", "Can be done again"),
        h("label", { class: "check" }, h("input", { type: "checkbox", "data-key": `req-${o.id}`, checked: !!o.requires, onchange: () => { if (o.requires) delete o.requires; else o.requires = { keyMoment: 1 }; commit(); } }), h("span", {}, "Only available once something is true")), o.requires && condition(o, "requires"),
        effectList(o.effects))),
      btn("Add an objective", () => { (t.objectives ??= []).push({ id: newId("objective", t.objectives), name: "New objective", text: "", ability: "str", kind: "examine", difficulty: 2, effects: [{ do: "flag", flag: "progress", add: 1 }] }); commit(); })),
    !t.battle && section("Vile champions", null, champions.map((id, i) => h("div", { class: "row" }, select(id, choices.champion(), (v) => { champions[i] = v as string; setChampions(champions); }, "Champion"), btn("Remove", () => setChampions(champions.filter((_, j) => j !== i)), { class: "tiny" }))),
      store.pack.champions.length ? btn("Add a champion", () => setChampions([...champions, store.pack.champions[0].id])) : h("p", { class: "hint" }, "Create one under Champions first.")),
    !t.battle && section("War engine", "It is crewed while a vile champion is on this tile.", pick(t, "warEngine", "Engine", choices.engine(), { none: "None" })),
    section("Connections", "On the enemy side of a battle tile, heroes can come in but can't leave that way.", h("div", { class: "links" }, others.map((o) => h("label", { class: "role" }, h("span", {}, o.name), select(linkOf(o), [["none", "Not connected"], ["path", "Path"], ["road", "Road"], ...(t.kind !== o.kind ? [["path-enemy", "Path, enemy side"], ["road-enemy", "Road, enemy side"]] as const : [])], (v) => {
      sc.paths = sc.paths.filter((e) => !((e.a === t.id && e.b === o.id) || (e.b === t.id && e.a === o.id)));
      if (v !== "none") sc.paths.push({ a: t.id, b: o.id, ...(String(v).startsWith("road") ? { road: true } : {}), ...(String(v).endsWith("enemy") ? { enemySide: true } : {}) });
      commit();
    }))))),
  ];
}
export function mapTab(): Child {
  const t = find(store.tile), tool = (id: Tool, label: string) => btn(label, () => { view.tool = id; view.from = null; render(); }, { class: view.tool === id ? "on" : "", "aria-pressed": String(view.tool === id) });
  watch(drawMap);
  const help = { move: "Drag tiles to move them. Drag the round handle to turn one, holding Shift for 15 degree steps. With a tile focused, arrow keys move it and [ ] turn it.", path: "Click two tiles to connect them. Click the same pair again to disconnect them.", road: "Click two tiles to join them by road. Heroes can travel any distance along roads in one action.", view: "Zoom in with the buttons on the map, then drag anywhere to look around. With any tool, scrolling also moves a zoomed map." }[view.tool];
  return h("div", { class: "map-tab" },
    h("div", { class: "map-side" },
      h("div", { class: "toolbar" }, tool("move", "Arrange"), tool("path", "Connect with paths"), tool("road", "Connect with roads"), tool("view", "Move view"), h("span", { class: "bar" }), btn("Add battle tile", () => addTile("battle")), btn("Add adventure tile", () => addTile("adventure")),
        h("label", { class: "check" }, h("input", { type: "checkbox", checked: view.snap, "data-key": "snap", onchange: (e: Event) => { view.snap = (e.target as HTMLInputElement).checked; } }), h("span", {}, "Snap edges together"))),
      h("p", { class: "hint" }, help), h("div", { class: "board-wrap" }, host, zoom.controls)),
    h("div", { class: "inspector panel" }, t ? inspector(t) : h("p", { class: "muted" }, "Select a tile to change its name, units, encounter, champions and more.")));
}
