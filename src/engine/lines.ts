// The spaces of one battle line. Position matters for fire, which burns one block (half a line) and everything on it.
// The counts on LineState (ready, shaken, barricade, fire) are kept in step with the spaces.
import type { LineState, RuleSet, Slot } from "./types";

const isUnit = (s: Slot) => s === "r" || s === "s" || s === "R" || s === "S";
export const blocks = (r: RuleSet): number => Math.max(1, Math.floor(r.lineCapacity / r.fireSpaces));
const blockOf = (r: RuleSet, i: number) => Math.min(blocks(r) - 1, Math.floor(i / r.fireSpaces));
/** The spaces of a block. The last block also takes any left over. */
const spaces = (r: RuleSet, b: number) => Array.from({ length: r.lineCapacity }, (_, i) => i).filter((i) => blockOf(r, i) === b);

function count(r: RuleSet, a: Slot[]) {
  const n = (...k: Slot[]) => a.filter((s) => k.includes(s)).length;
  return { ready: n("r", "R"), shaken: n("s", "S"), barricade: n("R", "S"), fire: Array.from({ length: blocks(r) }, (_, b) => spaces(r, b).every((i) => a[i] === "f")).filter(Boolean).length };
}
/** The empty space for the next unit: in the emptier half, so one fire can't catch everything. */
function nextSpace(r: RuleSet, a: Slot[]): number {
  let best = -1, fewest = Infinity;
  for (let b = 0; b < blocks(r); b++) {
    const at = spaces(r, b), free = at.find((i) => a[i] === ""), n = at.filter((i) => isUnit(a[i])).length;
    if (free !== undefined && n < fewest) { best = free; fewest = n; }
  }
  return best;
}
export function slotsOf(r: RuleSet, l: LineState): Slot[] {
  if (l.slots?.length === r.lineCapacity) {
    const c = count(r, l.slots);
    if (c.ready === l.ready && c.shaken === l.shaken && c.barricade === l.barricade && c.fire === l.fire) return [...l.slots];
  }
  // No layout yet (setup, or a game saved before spaces existed): spread the units out.
  const a = Array<Slot>(r.lineCapacity).fill("");
  for (let b = blocks(r) - 1, n = l.fire; n > 0 && b >= 0; b--, n--) for (const i of spaces(r, b)) a[i] = "f";
  for (let k = 0; k < l.ready + l.shaken; k++) {
    const i = nextSpace(r, a);
    if (i < 0) break;
    a[i] = k < l.ready ? (k < l.barricade ? "R" : "r") : k < l.barricade ? "S" : "s";
  }
  return a;
}
function edit<T>(r: RuleSet, l: LineState, f: (a: Slot[]) => T): T {
  const a = slotsOf(r, l), out = f(a);
  l.slots = a;
  Object.assign(l, count(r, a));
  if (!l.ready && !l.shaken) l.tactic = 0;
  return out;
}
/** Changes up to n spaces holding `from` (tried in order) and returns how many changed. */
const change = (a: Slot[], n: number, map: [Slot, Slot][]): number => {
  let done = 0;
  for (const [from, to] of map) for (let i = 0; i < a.length && done < n; i++) if (a[i] === from) { a[i] = to; done++; }
  return done;
};

export const settle = (r: RuleSet, l: LineState): LineState => { l.barricade = Math.min(l.barricade, l.ready + l.shaken); edit(r, l, () => 0); return l; };
/** Spaces a unit could go to. */
export const freeSpaces = (r: RuleSet, l: LineState): number[] => slotsOf(r, l).flatMap((x, i) => (x === "" ? [i] : []));
/** Where n units would go by default: spread over both halves. */
export const suggest = (r: RuleSet, l: LineState, n: number): number[] => {
  const a = slotsOf(r, l), out: number[] = [];
  for (let i = nextSpace(r, a); out.length < n && i >= 0; i = nextSpace(r, a)) { a[i] = "r"; out.push(i); }
  return out.sort((x, y) => x - y);
};
/** Puts units on the given empty spaces, ready ones first. */
export const put = (r: RuleSet, l: LineState, at: number[], ready: number) => edit(r, l, (a) => at.forEach((i, k) => { a[i] = k < ready ? "r" : "s"; }));
export const BRUSHES = ["ready", "shaken", "barricade", "fire", "clear"] as const;
export type Brush = (typeof BRUSHES)[number];
/** Changes one space by hand, as the editor does. Using a brush on a space that already has it clears the space. */
export const paint = (r: RuleSet, l: LineState, i: number, brush: Brush) => edit(r, l, (a) => {
  const was = a[i], block = spaces(r, blockOf(r, i));
  if (was === "f") for (const k of block) a[k] = "";
  if (brush === "fire") { if (was !== "f") for (const k of block) a[k] = "f"; return; }
  if (brush === "clear") { a[i] = ""; return; }
  const on = a[i] === "R" || a[i] === "S", shaken = a[i] === "s" || a[i] === "S";
  if (brush === "barricade") a[i] = on ? (shaken ? "s" : "r") : shaken ? "S" : "R";
  else { const next: Slot = brush === "ready" ? (on ? "R" : "r") : on ? "S" : "s"; a[i] = a[i] === next ? "" : next; }
});
export const refresh = (r: RuleSet, l: LineState, n: number) => edit(r, l, (a) => change(a, n, [["s", "r"], ["S", "R"]]));
/** Cards can't shake a unit on a barricade. */
export const shake = (r: RuleSet, l: LineState, n: number) => edit(r, l, (a) => change(a, n, [["r", "s"]]));
/** Ready units without a barricade. */
export const canShake = (r: RuleSet, l: LineState): number => slotsOf(r, l).filter((s) => s === "r").length;
/** Direct removal ignores the barricade, which goes too. */
export const remove = (r: RuleSet, l: LineState, n: number) => edit(r, l, (a) => change(a, n, [["s", ""], ["S", ""], ["r", ""], ["R", ""]]));
/** Takes up to n units off a line to move them elsewhere, ready ones first. Barricades stay behind. */
export const take = (r: RuleSet, l: LineState, n: number) => edit(r, l, (a) => {
  const ready = change(a, n, [["r", ""], ["R", ""]]);
  return { ready, shaken: change(a, n - ready, [["s", ""], ["S", ""]]) };
});
export const barricade = (r: RuleSet, l: LineState, n: number) => edit(r, l, (a) => (n < 0 ? -change(a, -n, [["S", "s"], ["R", "r"]]) : change(a, n, [["r", "R"], ["s", "S"]])));
/**
 * Barricades fall first, then ready units are shaken, then shaken units are removed.
 * destroy: hit units are removed outright. pierce: a barricade that falls also leaves its unit shaken. single: every hit lands on one unit.
 */
export const takeHits = (r: RuleSet, l: LineState, n: number, how: { destroy?: boolean; pierce?: boolean; single?: boolean } = {}) => edit(r, l, (a) => {
  if (how.single) {
    const i = ["r", "s", "R", "S"].map((k) => a.indexOf(k as Slot)).find((x) => x >= 0);
    if (i === undefined) return { fell: 0, shaken: 0, removed: 0 };
    let fell = 0, shaken = 0;
    if (n && (a[i] === "R" || a[i] === "S")) { a[i] = a[i] === "R" ? "r" : "s"; fell = 1; n--; }
    if (n && a[i] === "r") { a[i] = "s"; shaken = 1; n--; }
    if (n) { a[i] = ""; return { fell, shaken: 0, removed: 1 }; }
    return { fell, shaken, removed: 0 };
  }
  if (how.pierce || how.destroy) {
    const fell = change(a, n, how.pierce ? [["R", "s"], ["S", "s"]] : [["R", "r"], ["S", "s"]]);
    if (how.destroy) return { fell, shaken: 0, removed: change(a, n - fell, [["r", ""], ["s", ""]]) };
    n -= fell;
    const were = a.filter((s) => s === "s").length, shaken = change(a, n, [["r", "s"]]);
    return { fell, shaken, removed: change(a, Math.min(n - shaken, were + shaken), [["s", ""]]) };
  }
  const fell = change(a, n, [["R", "r"], ["S", "s"]]);
  const wasShaken = a.filter((s) => s === "s").length;
  const shaken = change(a, n - fell, [["r", "s"]]);
  const removed = change(a, Math.min(n - fell - shaken, wasShaken + shaken), [["s", ""]]);
  return { fell, shaken, removed };
});
export const freeBlocks = (r: RuleSet, l: LineState): { block: number; units: number }[] => {
  const a = slotsOf(r, l);
  return Array.from({ length: blocks(r) }, (_, block) => ({ block, at: spaces(r, block) })).filter((b) => b.at.some((i) => a[i] !== "f"))
    .map((b) => ({ block: b.block, units: b.at.filter((i) => isUnit(a[i])).length }));
};
export const burn = (r: RuleSet, l: LineState, block: number) => edit(r, l, (a) => {
  const at = spaces(r, block), lost = at.filter((i) => isUnit(a[i])).length;
  for (const i of at) a[i] = "f";
  return lost;
});
export const douse = (r: RuleSet, l: LineState) => edit(r, l, (a) => {
  const b = Array.from({ length: blocks(r) }, (_, k) => k).find((k) => spaces(r, k).every((i) => a[i] === "f"));
  if (b !== undefined) for (const i of spaces(r, b)) a[i] = "";
});
