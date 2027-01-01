import type { CardInst, Hero, Line, LineState, Pack, PublicState, RuleSet, Side, Slot } from "../engine/types";
import { blocks, slotsOf } from "../engine/lines";
import { byId, cardDef, classOf } from "../engine/rules";
import { h } from "./dom";
import { LINE_ICON, abilityClass, icon } from "./icons";
import { ui, type View } from "./view";

export const btn = (label: string, onclick: () => void, props: Record<string, unknown> = {}) => h("button", { onclick, ...props }, label);
export const toggle = <T,>(v: View, set: Set<T>, x: T) => { set.has(x) ? set.delete(x) : set.add(x); v.render(); };

/** A wide card with its full text, for answering a question. */
export function cardButton(p: Pack, c: CardInst, onclick: () => void, on = false) {
  const d = cardDef(p, c.card);
  return h("button", { class: `choice ${abilityClass(d.ability)}${on ? " on" : ""}`, "data-key": `q-${c.uid}`, "aria-pressed": on ? "true" : undefined, onclick },
    icon(d.ability ?? "equipment", 26), h("span", {}, h("strong", {}, d.name), h("span", { class: "small" }, d.text)));
}
export function powerButton(p: Pack, s: PublicState, x: Hero, id: string, onclick: () => void) {
  const w = byId(classOf(p, s, x.classId).powers, id);
  return h("button", { class: `choice ${abilityClass(w.ability)}`, "data-key": `q-${id}`, onclick }, icon(w.ability, 26),
    h("span", {}, h("strong", {}, w.name), h("span", { class: "small" }, `${w.text} Uses a ${w.ability.toUpperCase()} card.`)));
}
export const selected = (uid: string) => ui.cards.has(uid);

/** A number with buttons to change it, such as how many copies of a card a team has. */
export const counter = (key: string, name: string, title: string, n: number, set: (n: number) => void, most = 9, changed = false) =>
  h("div", { class: `counter${n ? " some" : ""}${changed ? " changed" : ""}`, title }, name && h("span", { class: "counter-name" }, name),
    h("span", { class: "row tight" }, btn("-", () => set(n - 1), { disabled: n < 1, "aria-label": `Fewer ${name || title}`, "data-key": `${key}-less` }), h("strong", {}, String(n)), btn("+", () => set(n + 1), { disabled: n >= most, "aria-label": `More ${name || title}`, "data-key": `${key}-more` })));
/** A list of ids where one of them appears exactly n times. */
export const setCount = (ids: string[], id: string, n: number) => [...ids.filter((x) => x !== id), ...Array<string>(n).fill(id)];

const SPACE: Record<Slot, string> = { "": "Empty", r: "Ready", s: "Shaken", R: "Ready, on a barricade", S: "Shaken, on a barricade", f: "On fire" };
/** The spaces of a line as buttons, with a gap between the parts that burn separately. */
export const lineSpaces = (r: RuleSet, l: LineState, side: Side, line: Line, each: (i: number, now: Slot) => { onclick: () => void; key: string; disabled?: boolean; chosen?: boolean; name?: string }) =>
  h("div", { class: `spaces ${side}` }, slotsOf(r, l).map((k, i) => {
    const o = each(i, k), on = k === "R" || k === "S", look = k === "f" ? "burning" : k === "" ? "empty" : k.toLowerCase() === "r" ? "ready" : "shaken", label = `${o.name ? `${o.name}, ` : ""}space ${i + 1}: ${o.chosen ? "new unit" : SPACE[k]}`;
    return h("button", { type: "button", class: `space ${look}${on ? " on-barricade" : ""}${o.chosen ? " chosen" : ""}${i && i % r.fireSpaces === 0 && i / r.fireSpaces < blocks(r) ? " half" : ""}`, title: label, "aria-label": label, "aria-pressed": o.chosen === undefined ? undefined : String(o.chosen), "data-key": o.key, disabled: !!o.disabled, onclick: o.onclick }, k === "f" ? "Fire" : icon(LINE_ICON[line], 24));
  }));
