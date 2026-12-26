// Form fields that edit an object in place.
import { h, type Child } from "../dom";
import { commit, slug } from "./store";

// Content is edited by key, and the validator checks the result.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Obj = any;
export type Choice = readonly [value: unknown, label: string];
interface Opts { optional?: boolean; wide?: boolean; hint?: string }

let n = 0;
/** Keys stay the same between redraws, so focus can be put back. */
export const resetKeys = () => { n = 0; };
export const key = () => `f${n++}`;
export const btn = (label: Child, onclick: () => void, props: Record<string, unknown> = {}) => h("button", { type: "button", "data-key": key(), onclick, ...props }, label);
const wrap = (label: string, input: HTMLElement, o: Opts = {}) => h("label", { class: `field${o.wide ? " wide" : ""}` }, h("span", {}, label), input, o.hint && h("span", { class: "hint" }, o.hint));

/** Things to update while a text field is being typed in, without rebuilding the page. */
let watchers: (() => void)[] = [];
export const clearWatchers = () => { watchers = []; };
export const refresh = () => watchers.forEach((f) => f());
export function watch(f: () => void) { watchers.push(f); f(); }
export function live(get: () => string, cls = ""): HTMLElement { const el = h("span", { class: cls }); watch(() => { el.textContent = get(); }); return el; }

export function text(o: Obj, k: string, label: string, opt: Opts & { long?: boolean; id?: boolean } = {}) {
  const el = h(opt.long ? "textarea" : "input", { "data-key": key(), value: o[k] ?? "", maxlength: 2000, ...(opt.long ? { rows: 3 } : {}),
    oninput: (e: Event) => {
      const v = (e.target as HTMLInputElement).value;
      if (!v && opt.optional) delete o[k]; else o[k] = opt.id ? slug(v) : v;
      refresh();
    },
    onchange: (e: Event) => { if (opt.id) (e.target as HTMLInputElement).value = o[k] ?? ""; commit(true); } });
  return wrap(label, el, { wide: opt.long, ...opt });
}
export function num(o: Obj, k: string, label: string, min: number, max: number, opt: Opts & { step?: number; zero?: boolean; placeholder?: string } = {}) {
  const el = h("input", { type: "number", "data-key": key(), min, max, step: opt.step ?? 1, value: o[k] ?? (opt.zero ? 0 : ""), placeholder: opt.placeholder,
    oninput: (e: Event) => {
      const raw = (e.target as HTMLInputElement).value, v = Number(raw);
      if (raw === "" || (opt.zero && v === 0)) { if (opt.optional || opt.zero) delete o[k]; }
      else if (Number.isFinite(v)) o[k] = Math.min(max, Math.max(min, v));
      refresh();
    },
    onchange: (e: Event) => { (e.target as HTMLInputElement).value = String(o[k] ?? (opt.zero ? 0 : "")); commit(true); } });
  return wrap(label, el, opt);
}
export function check(o: Obj, k: string, label: string, opt: { hint?: string; then?: () => void } = {}) {
  return h("label", { class: "check" }, h("input", { type: "checkbox", "data-key": key(), checked: !!o[k], onchange: (e: Event) => { if ((e.target as HTMLInputElement).checked) o[k] = true; else delete o[k]; opt.then?.(); commit(); } }), h("span", {}, label, opt.hint && h("span", { class: "hint" }, opt.hint)));
}
export function select(value: unknown, choices: Choice[], onPick: (v: unknown) => void, label?: string) {
  const at = choices.findIndex(([v]) => JSON.stringify(v) === JSON.stringify(value));
  return h("select", { "data-key": key(), "aria-label": label, onchange: (e: Event) => onPick(choices[Number((e.target as HTMLSelectElement).value)]?.[0]) },
    at < 0 && h("option", { value: "-1", selected: true }, value === undefined ? "Choose" : `Missing: ${JSON.stringify(value)}`), choices.map(([, l], i) => h("option", { value: i, selected: i === at }, l)));
}
export function pick(o: Obj, k: string, label: string, choices: Choice[], opt: Opts & { none?: string; then?: () => void } = {}) {
  const all: Choice[] = opt.none !== undefined ? [[undefined, opt.none], ...choices] : choices;
  return wrap(label, select(o[k], all, (v) => { if (v === undefined) delete o[k]; else o[k] = v; opt.then?.(); commit(); }), opt);
}
/** Checkboxes that build a list of values. */
export function many(values: unknown[], choices: Choice[], set: (v: unknown[]) => void) {
  return h("div", { class: "checks" }, choices.map(([v, l]) => h("label", { class: "check" }, h("input", { type: "checkbox", "data-key": key(), checked: values.includes(v),
    onchange: (e: Event) => { set((e.target as HTMLInputElement).checked ? [...values, v] : values.filter((x) => x !== v)); commit(); } }), h("span", {}, l))));
}
export const section = (title: string, hint: string | null, ...children: Child[]) => h("section", { class: "part" }, h("h3", {}, title), hint && h("p", { class: "hint" }, hint), ...children);
export const fields = (...children: Child[]) => h("div", { class: "fields" }, ...children);

/** Buttons that move or remove one entry of a list. */
export function rowTools(list: unknown[], i: number, what: string) {
  const swap = (j: number) => { [list[i], list[j]] = [list[j], list[i]]; commit(); };
  return h("div", { class: "tools" }, list.length > 1 && btn("↑", () => swap(i - 1), { disabled: i === 0, "aria-label": `Move ${what} up`, class: "tiny" }), list.length > 1 && btn("↓", () => swap(i + 1), { disabled: i === list.length - 1, "aria-label": `Move ${what} down`, class: "tiny" }),
    btn("Remove", () => { list.splice(i, 1); commit(); }, { "aria-label": `Remove ${what}`, class: "tiny" }));
}
