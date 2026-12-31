// The pack being edited, with undo, autosave and problem checking.
import demo from "../../../packs/demo.json";
import type { Pack, ScenarioDef } from "../../engine/types";
import { PACK_KEY } from "../keys";
import { upgrade } from "../../engine/migrate";
import { validatePack } from "../../engine/validate";

export const TABS = ["Scenario", "Map", "Goals", "Key moments", "Events", "Unit cards", "Commanders", "Champions", "War engines", "Classes", "Cards"] as const;
export type Tab = (typeof TABS)[number];

export const store = {
  pack: demo as unknown as Pack,
  scenario: 0, tab: "Map" as Tab, showProblems: false,
  sel: {} as Record<string, number>, // selected entry per list
  tile: null as string | null,
  filter: {} as Record<string, string>,
  problems: [] as string[],
};
const undo: string[] = [], redo: string[] = [];
let last = "";
let paint = () => {}, touch = () => {};
/** render = redraw everything; refresh = update only what depends on text being typed. */
export function onChange(render: () => void, refresh: () => void) { paint = render; touch = refresh; }
export const render = () => paint();
export const scenario = (): ScenarioDef => store.pack.scenarios[store.scenario] ?? store.pack.scenarios[0];

const persist = () => { try { localStorage.setItem(PACK_KEY, last); } catch { /* storage full or off: the pack still lives in this tab */ } };
/** Records a finished change. Pass quiet while a text field has focus, so the page isn't rebuilt under the pointer. */
export function commit(quiet = false) {
  const now = JSON.stringify(store.pack);
  if (now !== last) {
    undo.push(last); if (undo.length > 100) undo.shift();
    redo.length = 0; last = now;
    persist();
    store.problems = validatePack(store.pack);
  }
  quiet ? touch() : paint();
}
function restore(json: string) {
  store.pack = JSON.parse(json); last = json;
  store.scenario = Math.min(store.scenario, store.pack.scenarios.length - 1);
  if (!scenario().tiles.some((t) => t.id === store.tile)) store.tile = null;
  persist();
  store.problems = validatePack(store.pack);
  paint();
}
export const canUndo = () => undo.length > 0, canRedo = () => redo.length > 0;
export const goBack = () => { const x = undo.pop(); if (x) { redo.push(last); restore(x); } };
export const goForward = () => { const x = redo.pop(); if (x) { undo.push(last); restore(x); } };
/** Swaps in another pack. It can be undone. */
export function replacePack(p: Pack, sameScenarios = false) { undo.push(last); redo.length = 0; if (!sameScenarios) { store.scenario = 0; store.tile = null; } store.sel = {}; restore(JSON.stringify(p)); }
/** Whether the demo's stand-in unit cards are still in the pack. */
export const hasPlaceholders = () => store.pack.unitCards.some((c) => (demo as unknown as Pack).unitCards.some((d) => d.id === c.id));
export function load() {
  last = JSON.stringify(demo);
  try {
    const saved = localStorage.getItem(PACK_KEY), p = saved && upgrade(JSON.parse(saved));
    if (p && Array.isArray(p.scenarios) && p.scenarios.length) last = JSON.stringify(p);
  } catch { /* unreadable: start from the demo */ }
  store.pack = JSON.parse(last);
  store.problems = validatePack(store.pack);
}
export const demoPack = () => structuredClone(demo) as unknown as Pack;

export const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^[^a-z]+|-+$/g, "").slice(0, 40);
export function newId(name: string, taken: { id: string }[]): string {
  const base = slug(name) || "item", used = new Set([...taken.map((x) => x.id), "here", "random", "constructor", "enemy"]);
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) if (!used.has(`${base}-${i}`)) return `${base}-${i}`;
}

let timer = 0;
export function toast(text: string, ms = 5000) {
  const el = document.getElementById("toast")!;
  el.textContent = text; el.hidden = false;
  clearTimeout(timer); timer = window.setTimeout(() => (el.hidden = true), ms);
}
