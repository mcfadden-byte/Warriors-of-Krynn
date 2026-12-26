import type { CardInst, Hero, Pack, PublicState } from "../engine/types";
import { byId, cardDef, classOf } from "../engine/rules";
import { h } from "./dom";
import { abilityClass, icon } from "./icons";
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
    h("span", {}, h("strong", {}, w.name), h("span", { class: "small" }, `${w.text} Discards a ${w.ability.toUpperCase()} card.`)));
}
export const selected = (uid: string) => ui.cards.has(uid);
