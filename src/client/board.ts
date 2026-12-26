import { LINES, type Line, type Pack, type PublicState, type Side } from "../engine/types";
import { byId, currentHero, scenarioOf, strength } from "../engine/rules";
import { h, svg } from "./dom";

const SHAPES: Record<Line, string> = {
  foot: "M1.5 2H10.5V7.5Q10.5 11 6 13Q1.5 11 1.5 7.5Z", missile: "M6 1L11 13L6 10L1 13Z", mounted: "M6 1L11 7L6 13L1 7Z",
};
const unit = (line: Line, ready: boolean) =>
  svg("svg", { viewBox: "0 0 12 14", "aria-hidden": "true" }, svg("path", { d: SHAPES[line], fill: ready ? "currentColor" : "none", stroke: "currentColor", "stroke-width": 1.4 }));

export function board(p: Pack, s: PublicState, selected: string | null, reach: Set<string>, onSelect: (id: string) => void): HTMLElement {
  const sc = scenarioOf(p, s);
  const sideName = (x: Side) => p.sideNames?.[x] ?? x;
  const slots = (tile: string, side: Side, line: Line) => {
    const l = byId(s.tiles, tile).lines![side][line];
    const text = `${sideName(side)} ${line}: ${l.ready} ready, ${l.shaken} shaken${l.barricade ? `, ${l.barricade} barricade` : ""}${l.tactic ? `, ${l.tactic} tactic` : ""}${l.fire ? `, ${l.fire} fire` : ""}`;
    return h("span", { class: `slots ${side}`, role: "img", "aria-label": text, title: text },
      l.fire > 0 && h("b", { style: "color:var(--fire)" }, `fire ${l.fire}`), l.barricade > 0 && h("b", {}, `[${l.barricade}]`),
      Array.from({ length: l.ready }, () => unit(line, true)), Array.from({ length: l.shaken }, () => unit(line, false)), l.tactic > 0 && h("b", {}, `+${l.tactic}`));
  };

  const grid = h("div", { class: "board" });
  const nodes = new Map<string, HTMLElement>();
  for (const t of sc.tiles) {
    const st = byId(s.tiles, t.id), active = s.activeFlank === t.id && !st.controlled;
    const here = s.heroes.filter((x) => x.tile === t.id);
    const el = h("button", {
      class: `tile ${t.kind}${active ? " active" : ""}${reach.has(t.id) ? " reach" : ""}${selected === t.id ? " selected" : ""}`,
      style: `grid-column:${t.x + 1};grid-row:${t.y + 1}`, "data-tile": t.id, "aria-pressed": String(selected === t.id), onclick: () => onSelect(t.id),
    },
      h("header", {}, h("h3", {}, t.name), h("span", { class: "tag" }, [active && "active flank", st.stop && "stop", st.wilderness && "wilderness"].filter(Boolean).join(", "))),
      st.lines && !st.controlled && [
        st.commanders.map((c) => { const d = byId(p.commanders, c.id); return h("span", { class: `cmd ${d.side}${c.ready ? "" : " off"}` }, d.name + (c.ready ? "" : " (shaken)")); }),
        LINES.map((l) => h("div", { class: "line" }, slots(t.id, "alliance", l), h("span", { class: "mid" }, `${strength(st.lines!.alliance[l])} ${l} ${strength(st.lines!.enemy[l])}`), slots(t.id, "enemy", l))),
      ],
      st.controlled && h("span", { class: `held ${st.controlled}-text` }, `Held by ${sideName(st.controlled)}`),
      st.champion && h("span", { class: "cmd enemy" }, `Champion: ${byId(p.champions, st.champion).name}`),
      t.power && h("span", { class: "small muted" }, t.power.name),
      t.objectives?.map((o) => h("span", { class: "small muted" }, o.name + (st.done.includes(o.id) ? " (done)" : ""))),
      here.length > 0 && h("div", { class: "pawns" }, here.map((x) => h("span", { class: `pawn${x === currentHero(s) ? " now" : ""}` }, x.name))),
    );
    nodes.set(t.id, el);
    grid.append(el);
  }

  // Paths are measured after layout, so any grid position in a custom map just works.
  const paths = svg("svg", { class: "paths", "aria-hidden": "true" });
  grid.prepend(paths);
  const draw = () => {
    paths.replaceChildren(...sc.paths.map((e) => {
      const [a, b] = [nodes.get(e.a)!, nodes.get(e.b)!].map((n) => ({ x: n.offsetLeft + n.offsetWidth / 2, y: n.offsetTop + n.offsetHeight / 2 }));
      return svg("line", { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: e.road ? "#8d7f58" : "#4d655e", "stroke-width": e.road ? 7 : 3, ...(e.road ? {} : { "stroke-dasharray": "7 7" }) });
    }));
  };
  new ResizeObserver(draw).observe(grid);
  return grid;
}
