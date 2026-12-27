// Builds effects and conditions from menus, and describes them in words.
import { ABILITIES, LINES, TIERS, type Cond, type Effect } from "../../engine/types";
import { LINE_NAME, cap, words } from "../../engine/rules";
import { h, type Child } from "../dom";
import { btn, fields, key, num, pick, rowTools, select, text, type Choice, type Obj } from "./fields";
import { commit, scenario, store } from "./store";

const named = (xs: { id: string; name: string }[]): Choice[] => xs.map((x) => [x.id, x.name] as const);
export const sideName = (s: string) => store.pack.sideNames?.[s as "enemy"] ?? cap(s);
export const choices = {
  ability: (): Choice[] => ABILITIES.map((a) => [a, { str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma" }[a]] as const),
  tier: (): Choice[] => TIERS.map((t) => [t, cap(t)] as const),
  side: (): Choice[] => [["alliance", sideName("alliance")], ["enemy", sideName("enemy")]],
  line: (): Choice[] => LINES.map((l) => [l, LINE_NAME[l]] as const),
  lineRef: (): Choice[] => [...choices.line(), ["choose", "Any one line (chosen)"], ["all", "Every line"]],
  tile: (): Choice[] => named(scenario().tiles),
  battleTile: (): Choice[] => named(scenario().tiles.filter((t) => t.kind === "battle")),
  where: (): Choice[] => [["here", "This tile"], ["active", "The active flank"], ["choose", "A chosen flank"], ["all", "Every flank"], ...choices.battleTile().map(([v, l]) => [{ tile: v }, l] as const)],
  who: (): Choice[] => [["self", "The acting hero"], ["here", "Every hero on the tile"], ["all", "Every hero"], ["chooseHere", "A chosen hero on the tile"], ["choose", "Any chosen hero"]],
  champion: (): Choice[] => named(store.pack.champions),
  commander: (side?: string): Choice[] => named(store.pack.commanders.filter((c) => !side || c.side === side)),
  event: (): Choice[] => named(store.pack.events),
  engine: (): Choice[] => named(store.pack.warEngines ?? []),
  abilityCard: (): Choice[] => named(store.pack.abilityCards),
  timing: (): Choice[] => [["action", "Action (costs 1)"], ["free", "Free action"], ["battleStart", "Response: battle starts"], ["unitCard", "Response: unit card revealed"], ["afterDice", "Response: after dice"]],
  result: (): Choice[] => [["win", "Win"], ["hold", "Hold"], ["loss", "Loss"]],
};

/** Where effects are used: some only make sense while dice are out, or on unit cards. */
export interface Use { dice?: boolean; fight?: boolean }
type F = (e: Obj, u: Use) => Child;
interface Kind { label: string; group: string; make: () => Obj; form: F[]; only?: keyof Use; not?: keyof Use }
const side: F = (e) => pick(e, "side", "Side", choices.side()), line: F = (e) => pick(e, "line", "Line", choices.lineRef()), where: F = (e) => pick(e, "where", "Where", choices.where());
const who: F = (e) => pick(e, "who", "Who", choices.who()), tile: F = (e) => pick(e, "tile", "Tile", choices.tile()), amount = (label = "How many", lo = 1, hi = 20): F => (e) => num(e, "amount", label, lo, hi);
/** A number, or a named value worked out during play. */
const orValue = (k: string, label: string, value: string, name: string, use?: keyof Use): F => (e, u) => [
  (!use || u[use] || e[k] === value) && h("label", { class: "field" }, h("span", {}, label), select(e[k] === value ? value : 0, [[0, "A fixed number"], [value, name]], (v) => { e[k] = v === value ? value : 1; commit(); })),
  e[k] !== value && num(e, k, use && u[use] ? "Number" : label, 1, 20)];
const target = { side: "enemy", line: "infantry", where: "active" };
const firstTile = () => scenario().tiles[0]?.id, firstBattle = () => scenario().tiles.find((t) => t.battle)?.id;
export const KINDS: Record<Effect["do"], Kind> = {
  hit: { label: "Apply hits", group: "Units", make: () => ({ ...target, amount: 1 }), form: [side, line, where, orValue("amount", "Hits", "strengthDifference", "The strength difference", "fight")] },
  roll: { label: "Roll dice for hits", group: "Units", not: "dice", make: () => ({ ...target, dice: 2 }), form: [side, line, where, orValue("dice", "Dice", "strengthDifference", "The strength difference", "fight")] },
  addUnits: { label: "Add units", group: "Units", make: () => ({ ...target, amount: 1 }), form: [side, line, where, amount()] },
  removeUnits: { label: "Remove units", group: "Units", make: () => ({ ...target, amount: 1 }), form: [side, line, where, amount()] },
  shakeUnits: { label: "Shake units", group: "Units", make: () => ({ ...target, amount: 1 }), form: [side, line, where, amount()] },
  refreshUnits: { label: "Refresh units", group: "Units", make: () => ({ ...target, side: "alliance", amount: 1 }), form: [side, line, where, amount()] },
  token: { label: "Add or remove tokens", group: "Units", make: () => ({ token: "tactic", ...target, amount: 1 }), form: [(e) => pick(e, "token", "Token", [["tactic", "Tactic"], ["barricade", "Barricade"], ["fire", "Fire"]]), side, line, where, amount("How many (negative removes)", -20)] },
  commander: { label: "Ready or shake a commander", group: "Units", make: () => ({ side: "enemy", set: "shaken", where: "active" }), form: [side, (e) => pick(e, "set", "Make them", [["ready", "Ready"], ["shaken", "Shaken"]]), where] },
  ignoreShaken: { label: "Ignore shaken units' strength", group: "Units", make: () => ({ ...target }), form: [side, line, where] },
  keepTactics: { label: "Keep tactic tokens this battle", group: "Units", make: () => ({ side: "alliance" }), form: [side] },
  stress: { label: "Give or remove stress", group: "Heroes", make: () => ({ who: "self", amount: 1 }), form: [who, amount("Stress (negative recovers)", -20)] },
  returnCards: { label: "Return discarded cards", group: "Heroes", make: () => ({ who: "self", amount: 1 }), form: [who, amount()] },
  drawEquipment: { label: "Draw equipment", group: "Heroes", make: () => ({ who: "self", amount: 1 }), form: [who, amount("How many", 1, 5)] },
  pickEquipment: { label: "Draw equipment, keep one", group: "Heroes", make: () => ({ who: "self", from: 3 }), form: [who, (e) => num(e, "from", "Draw", 2, 6)] },
  gainActions: { label: "Gain actions", group: "Heroes", make: () => ({ amount: 1 }), form: [amount("Actions", -10, 10)] },
  step: { label: "Move one tile for free", group: "Heroes", make: () => ({ who: "self" }), form: [who] },
  moveHero: { label: "Place a hero on a tile", group: "Heroes", make: () => ({ who: "self", tile: firstTile() }), form: [who, tile] },
  moveSilently: { label: "Move silently this turn", group: "Heroes", make: () => ({}), form: [] },
  addDice: { label: "Roll more dice", group: "Dice", only: "dice", make: () => ({ amount: 1 }), form: [amount("Dice")] },
  rerollDice: { label: "Reroll dice", group: "Dice", only: "dice", make: () => ({ amount: 2 }), form: [amount("Up to")] },
  ignoreDice: { label: "Ignore dice", group: "Dice", only: "dice", make: () => ({ amount: 1 }), form: [amount("Up to")] },
  addHits: { label: "Add hits", group: "Dice", only: "dice", make: () => ({ amount: 1 }), form: [orValue("amount", "Hits", "halfStress", "Half the hero's stress")] },
  champion: { label: "Bring in a champion", group: "Map", make: () => ({ tile: scenario().tiles.find((t) => !t.battle)?.id ?? "here", champion: "random" }), form: [(e) => pick(e, "tile", "Tile", [["here", "This tile"], ...choices.tile()]), (e) => pick(e, "champion", "Champion", [["random", "Random, up to this tier"], [null, "Remove all champions"], ...choices.champion()])] },
  defeatChampion: { label: "Defeat a champion here", group: "Map", make: () => ({}), form: [] },
  warEngines: { label: "Every war engine acts", group: "Map", make: () => ({}), form: [] },
  warEngine: { label: "Place or remove a war engine", group: "Map", make: () => ({ tile: firstTile(), engine: null }), form: [tile, (e) => pick(e, "engine", "War engine", [[null, "Remove it"], ...choices.engine()])] },
  activeFlank: { label: "Change the active flank", group: "Map", make: () => ({ tile: firstBattle() }), form: [(e) => pick(e, "tile", "Flank", choices.battleTile())] },
  stopToken: { label: "Add or remove a stop", group: "Map", make: () => ({ tile: firstTile(), on: true }), form: [tile, (e) => pick(e, "on", "Stop", [[true, "Add"], [false, "Remove"]])] },
  wilderness: { label: "Add or remove wilderness", group: "Map", make: () => ({ tile: firstTile(), on: true }), form: [tile, (e) => pick(e, "on", "Wilderness", [[true, "Add"], [false, "Remove"]])] },
  flag: { label: "Count something", group: "Story", make: () => ({ flag: "progress", add: 1 }), form: [(e) => text(e, "flag", "Counter name", { id: true }), (e) => num(e, "add", "Add", -999, 999, { optional: true }), (e) => num(e, "set", "Or set to", -999, 999, { optional: true })] },
  keyMoment: { label: "Advance the key moment", group: "Story", make: () => ({}), form: [] },
  addEvent: { label: "Shuffle in an event", group: "Story", make: () => ({ event: store.pack.events[0]?.id }), form: [(e) => pick(e, "event", "Event", choices.event())] },
  special: { label: "Use this scenario's special rule", group: "Story", make: () => ({ id: scenario().special?.[0]?.id ?? "special-rule" }), form: [(e) => text(e, "id", "Rule name", { id: true, hint: `In this scenario: ${(scenario().special ?? []).map((x) => x.id).join(", ") || "none yet, add them under Goals"}` })] },
  log: { label: "Show a message", group: "Story", make: () => ({ text: "" }), form: [(e) => text(e, "text", "Message", { wide: true })] },
  end: { label: "End the scenario", group: "Story", make: () => ({ result: "win", text: "" }), form: [(e) => pick(e, "result", "Result", choices.result(), { none: "Decide by the outcomes list" }), (e) => text(e, "text", "What players read", { optional: true, wide: true })] },
  choose: { label: "Offer a choice", group: "Logic", make: () => ({ prompt: "Choose one", options: [{ label: "First option", effects: [] }, { label: "Second option", effects: [] }] }), form: [
    (e) => text(e, "prompt", "Question"), (e) => pick(e, "by", "Who decides", [["heroes", "The heroes"], ["enemy", "The enemy player"]], { none: "Whoever's card it is" }),
    (e, u) => h("div", { class: "wide stack" }, e.options.map((o: Obj, i: number) => h("div", { class: "nest" }, h("div", { class: "nest-head" }, text(o, "label", `Option ${i + 1}`), rowTools(e.options, i, `option ${i + 1}`)), effectList(o.effects, u))),
      e.options.length < 10 && btn("Add an option", () => { e.options.push({ label: "Another option", effects: [] }); commit(); }))] },
  if: { label: "Only if something is true", group: "Logic", make: () => ({ when: { keyMoment: 1 }, then: [] }), form: [
    (e) => h("div", { class: "wide" }, condition(e, "when")), (e, u) => h("div", { class: "wide nest" }, h("strong", {}, "Then"), effectList(e.then, u)),
    (e, u) => h("div", { class: "wide nest" }, h("strong", {}, "Otherwise"), effectList(e.else ?? [], u, (xs) => { if (xs.length) e.else = xs; else delete e.else; }))] },
};

const allowed = (k: Kind, u: Use) => (!k.only || u[k.only]) && (!k.not || !u[k.not]);
function kindMenu(value: string | null, u: Use, onPick: (k: Effect["do"]) => void, label: string) {
  const groups = [...new Set(Object.values(KINDS).map((k) => k.group))];
  return h("select", { "data-key": key(), "aria-label": label, class: value ? "" : "adder", onchange: (e: Event) => { const v = (e.target as HTMLSelectElement).value; if (v) onPick(v as Effect["do"]); } },
    !value && h("option", { value: "", selected: true }, label),
    groups.map((g) => { const ks = Object.entries(KINDS).filter(([id, k]) => k.group === g && (allowed(k, u) || id === value)); return ks.length > 0 && h("optgroup", { label: g }, ks.map(([id, k]) => h("option", { value: id, selected: id === value }, k.label))); }));
}
/** An ordered list of effects. Pass `set` when the list may not exist on its owner yet. */
export function effectList(list: Effect[], u: Use = {}, set?: (xs: Effect[]) => void): HTMLElement {
  const save = () => { set?.(list); commit(); };
  return h("div", { class: "effects" }, list.map((e: Obj, i) => {
    const k = KINDS[e.do as Effect["do"]];
    return h("div", { class: "effect" }, h("div", { class: "nest-head" }, kindMenu(e.do, u, (d) => { list[i] = { do: d, ...KINDS[d].make() }; save(); }, "What happens"), rowTools(list, i, "effect")),
      k && k.form.length > 0 && fields(k.form.map((f) => f(e, u))));
  }), list.length < 30 && kindMenu(null, u, (d) => { list.push({ do: d, ...KINDS[d].make() }); save(); }, "Add an effect"));
}

// ---------- Conditions ----------
const CONDS: { label: string; is: (c: Obj) => boolean; make: () => Cond; form: (c: Obj) => Child }[] = [
  { label: "A counter reaches a number", is: (c) => "flag" in c, make: () => ({ flag: "progress", gte: 1 }), form: (c) => [text(c, "flag", "Counter name", { id: true }), num(c, "gte", "At least", 0, 999)] },
  { label: "Champions defeated", is: (c) => "defeated" in c, make: () => ({ defeated: 3 }), form: (c) => num(c, "defeated", "At least", 0, 999) },
  { label: "Flanks controlled", is: (c) => "controlled" in c, make: () => ({ controlled: "alliance", gte: 2 }), form: (c) => [pick(c, "controlled", "By", choices.side()), num(c, "gte", "At least", 0, 20)] },
  { label: "One flank is controlled", is: (c) => "controlledBy" in c, make: () => ({ tile: firstBattle() ?? "", controlledBy: "alliance" }), form: (c) => [pick(c, "tile", "Flank", choices.battleTile()), pick(c, "controlledBy", "By", choices.side())] },
  { label: "Heroes stand on a tile", is: (c) => "heroAt" in c, make: () => ({ heroAt: firstTile() ?? "", gte: 1 }), form: (c) => [pick(c, "heroAt", "Tile", choices.tile()), num(c, "gte", "At least", 1, 8)] },
  { label: "A key moment is reached", is: (c) => "keyMoment" in c, make: () => ({ keyMoment: 1 }), form: (c) => num(c, "keyMoment", "Key moment", 0, 7) },
  { label: "A round is reached", is: (c) => "round" in c, make: () => ({ round: 5 }), form: (c) => num(c, "round", "Round", 1, 999) },
  { label: "The hero is in the wilderness", is: (c) => "wilderness" in c, make: () => ({ wilderness: true }), form: () => null },
  { label: "All of these", is: (c) => "all" in c, make: () => ({ all: [{ keyMoment: 1 }] }), form: (c) => group(c.all) },
  { label: "Any of these", is: (c) => "any" in c, make: () => ({ any: [{ keyMoment: 1 }] }), form: (c) => group(c.any) },
  { label: "Not this", is: (c) => "not" in c, make: () => ({ not: { keyMoment: 1 } }), form: (c) => h("div", { class: "wide nest" }, condition(c, "not")) },
];
const group = (list: Cond[]) => h("div", { class: "wide stack" }, list.map((_, i) => h("div", { class: "nest" }, condition(list, i), list.length > 1 && rowTools(list, i, "condition"))), list.length < 20 && btn("Add a condition", () => { list.push({ keyMoment: 1 }); commit(); }));
export function condition(o: Obj, k: string | number): HTMLElement {
  const c = o[k], at = CONDS.findIndex((x) => c && x.is(c));
  return h("div", { class: "cond" }, select(at, CONDS.map((x, i) => [i, x.label] as const), (i) => { o[k] = CONDS[i as number].make(); commit(); }, "Condition"), at >= 0 && fields(CONDS[at].form(c)));
}

// ---------- Words ----------
const label = (cs: Choice[], v: unknown) => (cs.find(([x]) => JSON.stringify(x) === JSON.stringify(v))?.[1] ?? String(v));
const plural = (n: unknown, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
export function sayCond(c: Obj): string {
  if (!c) return "";
  if ("flag" in c) return `"${words(c.flag)}" is ${c.gte} or more`;
  if ("defeated" in c) return `${plural(c.defeated, "champion")} defeated`;
  if ("controlled" in c) return `${sideName(c.controlled)} controls ${plural(c.gte, "flank")} or more`;
  if ("controlledBy" in c) return `${sideName(c.controlledBy)} controls ${label(choices.tile(), c.tile)}`;
  if ("heroAt" in c) return `${c.gte === 1 ? "a hero is" : `${c.gte} heroes are`} at ${label(choices.tile(), c.heroAt)}`;
  if ("keyMoment" in c) return `key moment ${c.keyMoment} is reached`;
  if ("round" in c) return `round ${c.round} is reached`;
  if ("wilderness" in c) return "the hero is in the wilderness";
  if ("not" in c) return `not (${sayCond(c.not)})`;
  return (c.all ?? c.any ?? []).map(sayCond).join("all" in c ? " and " : " or ");
}
export function say(list: Effect[]): string { return list.map((e) => sayOne(e)).filter(Boolean).map((s) => `${cap(s)}.`).join(" "); }
function sayOne(e: Obj): string {
  const spot = () => ({ here: "on this tile", active: "on the active flank", choose: "on any flank", all: "on every flank" } as Record<string, string>)[e.where] ?? `at ${label(choices.tile(), e.where?.tile)}`;
  const row = () => (e.line === "choose" ? `any ${sideName(e.side)} line` : e.line === "all" ? `every ${sideName(e.side)} line` : `the ${sideName(e.side)} ${LINE_NAME[e.line as "missile"]} line`);
  const hero = () => ({ self: "you", here: "every hero on this tile", all: "every hero", choose: "any hero", chooseHere: "a hero on this tile" } as Record<string, string>)[e.who];
  const you = e.who === "self", n = e.amount === "strengthDifference" ? "hits equal to the difference in combat strength" : plural(e.amount, "hit"), at = () => (e.tile === "here" ? "this tile" : label(choices.tile(), e.tile));
  switch (e.do as Effect["do"]) {
    case "hit": return `apply ${n} to ${row()} ${spot()}`;
    case "roll": return `roll ${e.dice === "strengthDifference" ? "dice equal to the difference in combat strength" : plural(e.dice, "battle dice").replace("dices", "dice").replace(/^1 battle dice/, "1 battle die")}. Apply hits to ${row()} ${spot()}`;
    case "addUnits": return `add ${plural(e.amount, "unit")} to ${row()} ${spot()}`;
    case "removeUnits": return `remove ${plural(e.amount, "unit")} from ${row()} ${spot()}`;
    case "shakeUnits": return `shake ${plural(e.amount, "unit")} in ${row()} ${spot()}`;
    case "refreshUnits": return `refresh ${plural(e.amount, "unit")} in ${row()} ${spot()}`;
    case "token": return `${e.amount < 0 ? "remove" : "add"} ${plural(Math.abs(e.amount), `${e.token} token`)} ${e.amount < 0 ? "from" : "to"} ${row()} ${spot()}`;
    case "commander": return `${e.set === "ready" ? "refresh" : "shake"} the ${sideName(e.side)} commander ${spot()}`;
    case "ignoreShaken": return `shaken units in ${row()} ${spot()} don't count this battle`;
    case "keepTactics": return `${sideName(e.side)} tactic tokens are kept this battle`;
    case "stress": return e.amount < 0 ? `${hero()} recover${you ? "" : "s"} ${-e.amount} stress` : `${hero()} take${you ? "" : "s"} ${e.amount} stress`;
    case "returnCards": return `${hero()} return${you ? "" : "s"} ${plural(e.amount, "discarded card")}`;
    case "drawEquipment": return `${hero()} draw${you ? "" : "s"} ${plural(e.amount, "equipment card")}`;
    case "pickEquipment": return `${hero()} draw${you ? "" : "s"} ${e.from} equipment cards and keep${you ? "" : "s"} 1`;
    case "gainActions": return `gain ${plural(e.amount, "action")}`;
    case "step": return `${hero()} move${you ? "" : "s"} one tile without using an action`;
    case "moveHero": return `place ${you ? "yourself" : hero()} at ${at()}`;
    case "moveSilently": return "this turn you pass stop tiles and leave champions freely";
    case "addDice": return `roll ${e.amount} more ${e.amount === 1 ? "die" : "dice"}`;
    case "rerollDice": return `reroll up to ${e.amount} dice`;
    case "ignoreDice": return `ignore up to ${e.amount} dice`;
    case "addHits": return e.amount === "halfStress" ? "add hits equal to half your stress, rounded up" : `add ${plural(e.amount, "hit")}`;
    case "champion": return e.champion === null ? `remove every champion from ${at()}` : `${e.champion === "random" ? "a random champion" : label(choices.champion(), e.champion)} appears at ${at()}`;
    case "defeatChampion": return "defeat a champion on your tile";
    case "warEngines": return "every war engine acts";
    case "warEngine": return e.engine ? `place ${label(choices.engine(), e.engine)} at ${at()}` : `remove the war engine at ${at()}`;
    case "activeFlank": return `${at()} becomes the active flank`;
    case "stopToken": return `${e.on ? "add a stop to" : "remove the stop from"} ${at()}`;
    case "wilderness": return `${at()} ${e.on ? "becomes" : "is no longer"} wilderness`;
    case "flag": return e.set !== undefined ? `set "${words(e.flag)}" to ${e.set}` : `add ${e.add ?? 0} to "${words(e.flag)}"`;
    case "keyMoment": return "advance the key moment";
    case "addEvent": return `shuffle ${label(choices.event(), e.event)} into the event deck`;
    case "special": return "follow this scenario's special rule";
    case "log": return String(e.text).replace(/\.$/, "");
    case "end": return e.text ? String(e.text).replace(/\.$/, "") : "the scenario ends";
    case "choose": return `choose one: ${e.options.map((o: Obj) => (/^(Infantry|Missile|Mounted)\b/.test(o.label) ? o.label : o.label.replace(/^./, (c: string) => c.toLowerCase()))).join(", or ")}`;
    case "if": return `if ${sayCond(e.when)}: ${say(e.then).replace(/\.$/, "")}${e.else?.length ? `. Otherwise: ${say(e.else).replace(/\.$/, "")}` : ""}`;
  }
}
/** A card's text, with a button that writes it from the effects. */
export const cardText = (o: Obj, effects: () => Effect[], k = "text") => h("div", { class: "wide with-button" }, text(o, k, "What players read", { long: true }), btn("Write it from the effects", () => { o[k] = say(effects()) || "No effect."; commit(); }, { class: "tiny" }));
export const useOf = (timing: string): Use => ({ dice: timing === "afterDice" });
