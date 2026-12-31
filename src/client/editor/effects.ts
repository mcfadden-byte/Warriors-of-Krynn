// Builds effects and conditions from menus, and describes them in words.
import { ABILITIES, COUNTS, FACES, FLANKS, LINES, TIERS, type Amount, type Cond, type Count, type Effect } from "../../engine/types";
import { FACE_NAME, LINE_NAME, cap, words } from "../../engine/rules";
import { h, type Child } from "../dom";
import { btn, check, fields, key, many, num, pick, rowTools, select, text, type Choice, type Obj } from "./fields";
import { commit, scenario, store } from "./store";

const named = (xs: { id: string; name: string }[]): Choice[] => xs.map((x) => [x.id, x.name] as const);
export const sideName = (s?: string) => (s ? store.pack.sideNames?.[s as "enemy"] ?? cap(s) : "");
export const choices = {
  ability: (): Choice[] => ABILITIES.map((a) => [a, { str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma" }[a]] as const),
  tier: (): Choice[] => TIERS.map((t) => [t, cap(t)] as const),
  side: (): Choice[] => [["alliance", sideName("alliance")], ["enemy", sideName("enemy")]],
  flank: (): Choice[] => FLANKS.map((f) => [f, cap(f.replace("-", " "))] as const),
  face: (): Choice[] => FACES.map((f) => [f, FACE_NAME[f]] as const),
  honor: (): Choice[] => named(store.pack.honor ?? []),
  line: (): Choice[] => LINES.map((l) => [l, LINE_NAME[l]] as const),
  lineRef: (): Choice[] => [...choices.line(), ["choose", "Any one line (chosen)"], ["choose2", "Any two lines (chosen)"], ["any", "Split between lines (chosen)"], ["all", "Every line"], ["fewest", "The line with the fewest units"], ["most", "The line with the most units"],
    ["mostReady", "The line with the most ready units"], ["mostShaken", "The line with the most shaken units"], ["mostBare", "The line with the most units without barricades"], ["attacking", "Every line that would attack"], ["skirmish", "The line on the skirmish die"], ["same", "The same line as before"]],
  tile: (): Choice[] => named(scenario().tiles),
  battleTile: (): Choice[] => named(scenario().tiles.filter((t) => t.kind === "battle")),
  where: (): Choice[] => [["here", "This tile"], ["active", "The active flank"], ["choose", "A chosen flank"], ["all", "Every flank"], ["neighbor", "A chosen neighboring flank"], ["neighbors", "Every neighboring flank"], ["same", "The same flank as before"], ["wilderness", "A chosen wilderness flank"], ["withHero", "A chosen flank with a hero"], ["fewestAllies", "The flank with the fewest allied units"],
    ...FLANKS.map((f) => [{ flank: f }, `The ${f.replace("-", " ")} flank`] as const), ...choices.battleTile().map(([v, l]) => [{ tile: v }, l] as const)],
  spot: (): Choice[] => [["here", "This tile"], ["nearActive", "A tile next to the active flank"], ["nearAny", "A tile next to any flank"], ...choices.tile()],
  who: (): Choice[] => [["self", "The acting hero"], ["here", "Every hero on the tile"], ["all", "Every hero"], ["chooseHere", "A chosen hero on the tile"], ["choose", "Any chosen hero"], ["choose2", "Two chosen heroes"], ["others2", "Two other heroes"]],
  champion: (): Choice[] => named(store.pack.champions),
  commander: (side?: string): Choice[] => store.pack.commanders.filter((c) => !side || c.side === side).map((x) => [x.id, x.index ? `${x.index} ${x.name}` : x.name] as const),
  event: (): Choice[] => named(store.pack.events),
  engine: (): Choice[] => (store.pack.warEngines ?? []).map((x) => [x.id, x.index ? `${x.index} ${x.name}` : x.name] as const),
  abilityCard: (): Choice[] => named(store.pack.abilityCards),
  timing: (): Choice[] => [["action", "Action (costs 1)"], ["free", "Free action"], ["battleStart", "Response: battle starts"], ["unitCard", "Response: unit card revealed"], ["afterDice", "Response: after dice"], ["championDefeated", "Response: you defeat a champion"], ["absorbed", "Response: you absorb hits"], ["heroMoved", "Response: another hero moves to a flank"], ["turnStart", "Start of any turn"]],
  only: (): Choice[] => [["champion", "Only against a champion"], ["skirmish", "Only in a skirmish"], ["all-out", "Only in an all-out battle"]],
  result: (): Choice[] => [["win", "Win"], ["hold", "Hold"], ["loss", "Loss"]],
};

/** Where effects are used: some only make sense while dice are out, or on unit cards. */
export interface Use { dice?: boolean; fight?: boolean }
type F = (e: Obj, u: Use) => Child;
interface Kind { label: string; group: string; make: () => Obj; form: F[]; only?: keyof Use; not?: keyof Use }
const side: F = (e) => pick(e, "side", "Side", choices.side()), line: F = (e) => pick(e, "line", "Line", choices.lineRef()), tagged = (k: string, label: string, cs: () => Choice[]): F => (e) => { // a place from a list, or every tile with a tag
  const v = e[k], byTag = v && typeof v === "object" && "tag" in v;
  return [h("label", { class: "field" }, h("span", {}, label), select(byTag ? "#tag" : v, [...cs(), ["#tag", "Tiles with a tag"]], (x) => { e[k] = x === "#tag" ? { tag: "my-tag" } : x; commit(); })), byTag && text(v, "tag", "Tag", { id: true })];
}, where: F = tagged("where", "Where", choices.where);
/** Lets an effect apply only to lines of a certain size. */
const sized: F = (e) => e.having ? [num(e.having, "min", "Lines with at least", 0, 20, { optional: true }), num(e.having, "max", "Lines with at most", 0, 20, { optional: true }), btn("Any size", () => { delete e.having; commit(); }, { class: "tiny" })] : btn("Limit by line size", () => { e.having = { max: 2 }; commit(); }, { class: "tiny" });
const yes = (k: string, label: string): F => (e) => check(e, k, label);
const who: F = (e) => pick(e, "who", "Who", choices.who()), tile: F = (e) => pick(e, "tile", "Tile", choices.tile()), amount = (label = "How many", lo = 1, hi = 20): F => (e) => num(e, "amount", label, lo, hi);
const COUNT_NAME: Record<Count, string> = { strengthDifference: "The strength difference", attackers: "Units in the attacking line", heroes: "Heroes in play", heroesHere: "Heroes on this tile", stress: "The hero's stress", hits: "Hits of the last roll", absorbed: "Hits just absorbed", shortfall: "Units missing to match the line facing it", shaken: "Shaken units in that line" };
/** A number, or something counted during play, which can be multiplied and added to. */
const counted = (k: string, label: string, lo = 1, hi = 20): F => (e, u) => {
  const v: Amount = e[k], kind = typeof v === "number" ? "#" : typeof v === "string" ? v : "flag" in v ? "#flag" : v.of;
  const options: Choice[] = [["#", "A fixed number"], ...COUNTS.filter((c) => u.fight || kind === c || (c !== "strengthDifference" && c !== "attackers")).map((c) => [c, COUNT_NAME[c]] as const), ["#flag", "A counter"]];
  return [h("label", { class: "field" }, h("span", {}, label), select(kind, options, (x) => { e[k] = x === "#" ? 1 : x === "#flag" ? { flag: "progress" } : { of: x }; commit(); })),
    typeof v === "number" ? num(e, k, lo < 0 ? "Number (negative removes)" : "Number", lo, hi) : typeof v === "object" && ("flag" in v ? text(v, "flag", "Counter name", { id: true }) : [num(v, "times", "Times", 1, 20, { optional: true, placeholder: "1" }), num(v, "plus", "Plus", -20, 20, { optional: true, placeholder: "0" })])];
};
const TOKENS: Choice[] = [["tactic", "Tactic"], ["barricade", "Barricade"], ["fire", "Fire"]];
const target = { side: "enemy", line: "infantry", where: "active" };
const firstTile = () => scenario().tiles[0]?.id, firstBattle = () => scenario().tiles.find((t) => t.battle)?.id;
export const KINDS: Record<Effect["do"], Kind> = {
  hit: { label: "Apply hits", group: "Units", make: () => ({ ...target, amount: 1 }), form: [side, line, where, counted("amount", "Hits"), sized, yes("destroy", "Units that take a hit are removed"), yes("pierce", "Barricades that fall also leave the unit shaken"), yes("single", "All hits go to one unit")] },
  roll: { label: "Roll dice for hits", group: "Units", not: "dice", make: () => ({ ...target, dice: 2 }), form: [side, line, where, counted("dice", "Dice"), sized, (e) => num(e, "bonus", "Extra hits", 0, 20, { optional: true }), (e) => pick(e, "woe", "Woe", [["none", "Does nothing"], ["alliance", `Hits ${sideName("alliance")} units`], ["enemy", `Hits ${sideName("enemy")} units`], ["removes", "Removes attacking units"]], { none: "Hits the attacking line" }), (e) => pick(e, "as", "Each hit", [["removal", "Removes a unit"]], { none: "Is a normal hit" }), yes("noDoubles", "Double hits count for nothing"), yes("destroy", "Units that take a hit are removed"), yes("pierce", "Barricades that fall also leave the unit shaken")] },
  addUnits: { label: "Add units", group: "Units", make: () => ({ ...target, amount: 1 }), form: [side, line, where, counted("amount", "How many"), sized, yes("shaken", "They arrive shaken")] },
  removeUnits: { label: "Remove units", group: "Units", make: () => ({ ...target, amount: 1 }), form: [side, line, where, counted("amount", "How many"), sized] },
  shakeUnits: { label: "Shake units", group: "Units", make: () => ({ ...target, amount: 1 }), form: [side, line, where, counted("amount", "How many"), sized, yes("discount", "They add no combat strength this battle")] },
  refreshUnits: { label: "Refresh units", group: "Units", make: () => ({ ...target, side: "alliance", amount: 1 }), form: [side, line, where, counted("amount", "How many"), sized] },
  token: { label: "Add or remove tokens", group: "Units", make: () => ({ token: "tactic", ...target, amount: 1 }), form: [(e) => pick(e, "token", "Token", TOKENS), side, line, where, counted("amount", "How many", -20), sized] },
  removeTokens: { label: "Remove chosen tokens", group: "Units", make: () => ({ tokens: ["fire"], amount: 1, where: "choose" }), form: [amount("Up to"), (e) => pick(e, "where", "Where", [["here", "This tile"], ["choose", "Any flank"]]), (e) => h("div", { class: "wide" }, many(e.tokens, TOKENS, (v) => { e.tokens = v; }))] },
  moveTokens: { label: "Move tokens on this tile", group: "Units", make: () => ({ token: "tactic", amount: 1 }), form: [(e) => pick(e, "token", "Token", TOKENS), amount("Up to")] },
  commandPower: { label: "Use a commander's power", group: "Units", make: () => ({ side: "enemy", where: "active" }), form: [side, where] },
  rollCheck: { label: "Roll dice and compare", group: "Logic", not: "dice", make: () => ({ dice: 1, results: [{ min: 1, effects: [] }] }), form: [counted("dice", "Dice"), (e, u) => h("div", { class: "wide stack" }, e.results.map((o: Obj, i: number) => h("div", { class: "nest" }, h("div", { class: "nest-head" }, num(o, "min", "With at least this many hits", 0, 20, { zero: false }), rowTools(e.results, i, "result")), effectList(o.effects, u))),
    e.results.length < 10 && btn("Add a result", () => { e.results.push({ min: e.results.length + 1, effects: [] }); commit(); }), h("p", { class: "hint" }, "Only the highest result reached happens."))] },
  at: { label: "Do things at a place", group: "Logic", make: () => ({ where: "all", effects: [] }), form: [(e, u) => {
      const v = e.where, byChampion = v && typeof v === "object" && "champion" in v;
      return byChampion ? [pick(v, "champion", "Every tile with", choices.champion()), btn("Pick a place instead", () => { e.where = "all"; commit(); }, { class: "tiny" })]
        : [where(e, u), store.pack.champions.length > 0 && btn("Pick tiles by champion", () => { e.where = { champion: store.pack.champions[0].id }; commit(); }, { class: "tiny" })];
    }, (e) => e.where === "choose" && num(e, "times", "Different flanks", 2, 5, { optional: true, placeholder: "1" }), (e, u) => h("div", { class: "wide nest" }, h("strong", {}, "There, with \"this tile\" meaning that place"), effectList(e.effects, u))] },
  rollLine: { label: "Roll the skirmish die", group: "Logic", make: () => ({}), form: [() => h("p", { class: "hint wide" }, "After this, \"the same line as before\" means the line rolled.")] },
  asHero: { label: "A hero on the tile acts", group: "Logic", make: () => ({ effects: [] }), form: [(e, u) => h("div", { class: "wide nest" }, h("strong", {}, "That hero"), effectList(e.effects, u))] },
  discardFor: { label: "Use more cards for more", group: "Logic", make: () => ({ effects: [] }), form: [(e) => num(e, "most", "At most", 1, 20, { optional: true, placeholder: "Any number" }), (e, u) => h("div", { class: "wide nest" }, h("strong", {}, "For each extra card used"), effectList(e.effects, u))] },
  nextCard: { label: "Reveal another unit card", group: "Battle", make: () => ({}), form: [yes("later", "After the revealed card is resolved")] },
  pickCard: { label: "Look at unit cards, reveal one", group: "Battle", make: () => ({ from: 3 }), form: [(e) => num(e, "from", "Cards", 1, 6)] },
  cancelCard: { label: "Ignore the revealed unit card", group: "Battle", make: () => ({}), form: [] },
  retarget: { label: "Change the revealed card's target", group: "Battle", make: () => ({ line: "choose" }), form: [(e) => pick(e, "line", "To", [["choose", "A chosen line"], ["any", "Any units"]])] },
  fightRule: { label: "Change this fight", group: "Battle", make: () => ({ rule: "woeHits" }), form: [(e) => pick(e, "rule", "Change", [["woeHits", "Woe also counts as a hit"], ["noWoe", "Woe is ignored"], ["moreDice", "Extra dice"], ["destroy", "Units that take a hit are removed"]], { then: () => { delete e.amount; delete e.side; if (e.rule === "moreDice") e.amount = 1; if (e.rule === "destroy") e.side = "enemy"; } }), (e) => e.rule === "moreDice" && num(e, "amount", "Dice", 1, 20), (e) => e.rule === "destroy" && pick(e, "side", "Side", choices.side())] },
  battleRule: { label: "Change this battle", group: "Battle", make: () => ({ rule: "ties" }), form: [(e) => pick(e, "rule", "Change", [["ties", `${sideName("alliance")} wins ties`], ["attack", `${sideName("alliance")} attacks wherever it has units`], ["raise", "Each enemy unit removed raises a shaken allied unit"], ["skip", "Skip the battle"]])] },
  shareHeal: { label: "Share out stress recovery", group: "Heroes", make: () => ({ amount: 3 }), form: [amount("Stress in total")] },
  removeCard: { label: "Remove an ability card from the game", group: "Heroes", make: () => ({}), form: [(e) => pick(e, "ability", "Only", choices.ability(), { none: "Any ability" }), (e) => pick(e, "not", "Except", choices.ability(), { none: "No exception" })] },
  place: { label: "Place a hero elsewhere", group: "Heroes", make: () => ({ who: "self", to: "any" }), form: [(e) => pick(e, "who", "Who", [["self", "The acting hero"], ["other", "Another hero, onto this tile"]], { then: () => { if (e.who === "other") { e.to = "here"; delete e.within; delete e.bring; } } }), (e) => e.who === "self" && [pick(e, "to", "To", [["any", "Any tile"], ["battle", "Any battle tile"], ["wilderness", "Any wilderness tile"], ["wildernessBattle", "Any wilderness battle tile"], ["here", "This tile"]]), num(e, "within", "Within this many tiles", 1, 20, { optional: true, placeholder: "Any distance" }), check(e, "bring", "May bring a hero along"), h("div", { class: "wide nest" }, h("strong", {}, "Then, at the new tile"), effectList(e.then ?? [], {}, (xs) => { if (xs.length) e.then = xs; else delete e.then; }))]] },
  remoteEncounter: { label: "Use encounters on other tiles", group: "Heroes", make: () => ({}), form: [] },
  succeed: { label: "Succeed at a conflict or encounter", group: "Heroes", make: () => ({ ability: "cha" }), form: [(e) => pick(e, "ability", "Of this ability", choices.ability())] },
  gainHonor: { label: "Put honor cards into play", group: "Heroes", make: () => ({ amount: 1 }), form: [amount("How many", 1, 5)] },
  setDice: { label: "Set dice", group: "Dice", only: "dice", make: () => ({ amount: 1, to: ["hit"] }), form: [amount("Up to"), (e) => h("div", { class: "wide" }, many(e.to, choices.face(), (v) => { e.to = v; }))] },
  changeDice: { label: "Change every die of one face", group: "Dice", only: "dice", make: () => ({ from: "woe", to: "miss" }), form: [(e) => pick(e, "from", "From", choices.face()), (e) => pick(e, "to", "To", choices.face())] },
  doubleWoe: { label: "Count each woe twice", group: "Dice", only: "dice", make: () => ({}), form: [] },
  moveChampion: { label: "Move a champion", group: "Map", make: () => ({ champion: store.pack.champions[0]?.id, tile: "nearActive" }), form: [(e) => pick(e, "champion", "Champion", choices.champion()), tagged("tile", "To", choices.spot)] },
  drawAgain: { label: "Skip this event's battle, reveal another", group: "Story", make: () => ({}), form: [yes("remove", "This event leaves the game")] },
  orderEvents: { label: "Look at the next events", group: "Story", make: () => ({ from: 3 }), form: [(e) => num(e, "from", "Events", 2, 6)] },
  commander: { label: "Ready or shake a commander", group: "Units", make: () => ({ side: "enemy", set: "shaken", where: "active" }), form: [side, (e) => pick(e, "set", "Make them", [["ready", "Ready"], ["shaken", "Shaken"]]), where] },
  ignoreShaken: { label: "Ignore shaken units' strength", group: "Units", make: () => ({ ...target }), form: [side, line, where, sized] },
  keepTactics: { label: "Keep tactic tokens this battle", group: "Units", make: () => ({ side: "alliance" }), form: [side] },
  stress: { label: "Give or remove stress", group: "Heroes", make: () => ({ who: "self", amount: 1 }), form: [who, counted("amount", "Stress (negative recovers)", -20)] },
  returnCards: { label: "Return used cards", group: "Heroes", make: () => ({ who: "self", amount: 1 }), form: [who, amount(), (e) => pick(e, "not", "Except", choices.ability(), { none: "No exception" })] },
  drawEquipment: { label: "Draw equipment", group: "Heroes", make: () => ({ who: "self", amount: 1 }), form: [who, amount("How many", 1, 5)] },
  pickEquipment: { label: "Draw equipment, keep one", group: "Heroes", make: () => ({ who: "self", from: 3 }), form: [who, (e) => num(e, "from", "Draw", 2, 6)] },
  gainActions: { label: "Gain actions", group: "Heroes", make: () => ({ amount: 1 }), form: [amount("Actions", -10, 10)] },
  step: { label: "Move without an action", group: "Heroes", make: () => ({ who: "self" }), form: [who, (e) => num(e, "amount", "Up to this many tiles", 1, 20, { optional: true, placeholder: "Exactly 1" })] },
  moveHero: { label: "Place a hero on a tile", group: "Heroes", make: () => ({ who: "self", tile: firstTile() }), form: [who, tile] },
  moveSilently: { label: "Leave champions freely this turn", group: "Heroes", make: () => ({}), form: [yes("stops", "Stop tiles still end movement")] },
  addDice: { label: "Roll more dice", group: "Dice", only: "dice", make: () => ({ amount: 1 }), form: [amount("Dice")] },
  rerollDice: { label: "Reroll dice", group: "Dice", only: "dice", make: () => ({ amount: 2 }), form: [amount("Up to")] },
  ignoreDice: { label: "Ignore dice", group: "Dice", only: "dice", make: () => ({ amount: 1 }), form: [amount("Up to")] },
  addHits: { label: "Add hits", group: "Dice", only: "dice", make: () => ({ amount: 1 }), form: [(e) => h("label", { class: "field" }, h("span", {}, "Hits"), select(e.amount === "halfStress" ? "halfStress" : 0, [[0, "A fixed number"], ["halfStress", "Half the hero's stress, rounded up"]], (v) => { e.amount = v === "halfStress" ? v : 1; commit(); })), (e) => e.amount !== "halfStress" && num(e, "amount", "Number", 1, 20)] },
  champion: { label: "Bring in a champion", group: "Map", make: () => ({ tile: scenario().tiles.find((t) => !t.battle)?.id ?? "here", champion: "random" }), form: [tagged("tile", "Tile", choices.spot), (e) => pick(e, "champion", "Champion", [["random", "Random"], [null, "Remove all champions"], ...choices.champion()])] },
  defeatChampion: { label: "Defeat a champion", group: "Map", make: () => ({}), form: [yes("anywhere", "On any tile"), yes("stress", "The hero takes stress equal to its difficulty"), (e) => num(e, "difficulty", "Only difficulty", 1, 20, { optional: true, placeholder: "Any" })] },
  warEngines: { label: "Every war engine acts", group: "Map", make: () => ({}), form: [] },
  warEngine: { label: "Place or remove a war engine", group: "Map", make: () => ({ tile: firstTile(), engine: null }), form: [tile, (e) => pick(e, "engine", "War engine", [[null, "Remove it"], ...choices.engine()])] },
  activeFlank: { label: "Change the active flank", group: "Map", make: () => ({ where: "choose" }), form: [where] },
  stopToken: { label: "Add or remove a stop", group: "Map", make: () => ({ tile: firstTile(), on: true }), form: [(e) => pick(e, "tile", "Tile", [["here", "This tile"], ...choices.tile()]), (e) => pick(e, "on", "Stop", [[true, "Add"], [false, "Remove"]])] },
  wilderness: { label: "Add or remove wilderness", group: "Map", make: () => ({ tile: firstTile(), on: true }), form: [(e) => pick(e, "tile", "Tile", [["here", "This tile"], ...choices.tile()]), (e) => num(e, "limit", "Most tokens in play", 1, 20, { optional: true, placeholder: "No limit" }), (e) => pick(e, "on", "Wilderness", [[true, "Add"], [false, "Remove"]])] },
  flag: { label: "Count something", group: "Story", make: () => ({ flag: "progress", add: 1 }), form: [(e) => text(e, "flag", "Counter name", { id: true }), (e, u) => e.add === undefined ? num(e, "set", "Set to", -999, 999) : counted("add", "Add", -999, 999)(e, u), (e) => btn(e.add === undefined ? "Add instead" : "Set instead", () => { if (e.add === undefined) { e.add = 1; delete e.set; } else { e.set = 0; delete e.add; } commit(); }, { class: "tiny" })] },
  keyMoment: { label: "Advance the key moment", group: "Story", make: () => ({}), form: [] },
  addEvent: { label: "Shuffle in an event", group: "Story", make: () => ({ event: store.pack.events[0]?.id }), form: [(e) => pick(e, "event", "Event", choices.event()), yes("discard", "Into the discard pile, if it isn't in play")] },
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
  { label: "A commander here is ready or shaken", is: (c) => "commander" in c, make: () => ({ commander: "alliance", is: "ready" }), form: (c) => [pick(c, "commander", "Side", choices.side()), pick(c, "is", "Is", [["ready", "Ready"], ["shaken", "Shaken"]])] },
  { label: "Every commander of a side is ready", is: (c) => "commandersReady" in c, make: () => ({ commandersReady: "enemy" }), form: (c) => pick(c, "commandersReady", "Side", choices.side()) },
  { label: "A side has shaken units here", is: (c) => "shaken" in c, make: () => ({ shaken: "alliance" }), form: (c) => pick(c, "shaken", "Side", choices.side()) },
  { label: "A side has a fire here", is: (c) => "fire" in c, make: () => ({ fire: "alliance" }), form: (c) => pick(c, "fire", "Side", choices.side()) },
  { label: "This card has changed something", is: (c) => "changed" in c, make: () => ({ changed: true }), form: () => null },
  { label: "The hero has a lot of stress", is: (c) => "stress" in c, make: () => ({ stress: 3 }), form: (c) => num(c, "stress", "At least", 1, 30) },
  { label: "The revealed unit card is", is: (c) => "attack" in c, make: () => ({ attack: "enemy" }), form: (c) => [pick(c, "attack", "Side", choices.side()), pick(c, "line", "Line", choices.line(), { none: "Any line" })] },
  { label: "A champion is in play", is: (c) => "champion" in c, make: () => ({ champion: store.pack.champions[0]?.id ?? "champion" }), form: (c) => pick(c, "champion", "Champion", choices.champion()) },
  { label: "A tile with a tag is in play", is: (c) => "tag" in c, make: () => ({ tag: "my-tag" }), form: (c) => text(c, "tag", "Tag", { id: true }) },
  { label: "The active flank has a tag", is: (c) => "activeTag" in c, make: () => ({ activeTag: "my-tag" }), form: (c) => text(c, "activeTag", "Tag", { id: true }) },
  { label: "A hero is on a tagged tile without champions", is: (c) => "heroAtTag" in c, make: () => ({ heroAtTag: "my-tag" }), form: (c) => text(c, "heroAtTag", "Tag", { id: true }) },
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
  if ("commander" in c) return `the ${sideName(c.commander)} commander is ${c.is}`;
  if ("commandersReady" in c) return `every ${sideName(c.commandersReady)} commander is ready`;
  if ("shaken" in c) return `${sideName(c.shaken)} has shaken units here`;
  if ("fire" in c) return `a fire burns on one of the ${sideName(c.fire)} lines here`;
  if ("changed" in c) return "this card has changed something";
  if ("stress" in c) return `you have ${c.stress} or more stress`;
  if ("attack" in c) return `it is a ${sideName(c.attack)}${c.line ? ` ${LINE_NAME[c.line as "missile"]}` : ""} unit card`;
  if ("champion" in c) return `${label(choices.champion(), c.champion)} is in play`;
  if ("activeTag" in c) return `the active flank is tagged "${words(c.activeTag)}"`;
  if ("heroAtTag" in c) return `a hero is on a tile tagged "${words(c.heroAtTag)}" with no champion`;
  if ("tag" in c) return `a tile tagged "${words(c.tag)}" is in play`;
  if ("not" in c && "changed" in c.not) return "nothing has changed";
  if ("not" in c) return `not (${sayCond(c.not)})`;
  return (c.all ?? c.any ?? []).map(sayCond).join("all" in c ? " and " : " or ");
}
export function say(list: Effect[]): string { return list.map((e) => sayOne(e)).filter(Boolean).map((s) => `${cap(s)}.`).join(" "); }
function sayOne(e: Obj): string {
  const place = (w: Obj): string => typeof w === "object" ? ("tag" in w ? `on each tile tagged "${words(w.tag)}"` : "champion" in w ? `on each tile with ${label(choices.champion(), w.champion)}` : "flank" in w ? `on the ${w.flank.replace("-", " ")} flank` : `at ${label(choices.tile(), w.tile)}`)
    : ({ here: "on this tile", active: "on the active flank", choose: "on any flank", all: "on every flank", neighbor: "on a neighboring flank", neighbors: "on every neighboring flank", same: "there", wilderness: "on any wilderness flank", withHero: "on a flank with a hero", fewestAllies: "on the flank with the fewest allied units" } as Record<string, string>)[w] ?? "";
  const spot = () => place(e.where);
  const S = () => sideName(e.side), size = () => { const { min, max } = e.having ?? {}; return min && max ? ` with ${min} to ${max} units` : min ? ` with at least ${min} units` : max ? ` with ${max} or fewer units` : ""; };
  const row = () => (({ choose: `any ${S()} line`, choose2: `two ${S()} lines`, all: `every ${S()} line`, any: `${S()} lines in any combination`, fewest: `the ${S()} line with the fewest units`, most: `the ${S()} line with the most units`, mostReady: `the ${S()} line with the most ready units`, mostShaken: `the ${S()} line with the most shaken units`, mostBare: `the ${S()} line with the most units without barricades`, attacking: `every line where ${S()} would attack`, skirmish: `the ${S()} line shown by the skirmish die`, same: `the same ${S()} line` } as Record<string, string>)[e.line] ?? `the ${S()} ${LINE_NAME[e.line as "missile"]} line`) + size();
  const hero = () => ({ self: "you", here: "every hero on this tile", all: "every hero", choose: "any hero", chooseHere: "a hero on this tile", choose2: "each of 2 heroes", others2: "each of 2 other heroes" } as Record<string, string>)[e.who];
  /** An amount in words, such as "2 hits" or "hits equal to the number of heroes in play, plus 1". */
  const some = (v: Obj, w: string, ws = `${w}s`): string => {
    if (typeof v === "number") return v >= 20 ? `all ${ws}` : `${Math.abs(v)} ${Math.abs(v) === 1 ? w : ws}`;
    if (typeof v === "object" && "flag" in v) return `${ws} equal to "${words(v.flag)}"`;
    const of = typeof v === "string" ? v : v.of, what = ({ strengthDifference: "the difference in combat strength", attackers: "the number of attacking units", heroes: "the number of heroes in play", heroesHere: "the number of heroes on this tile", stress: "your stress", hits: "the hits rolled", absorbed: "the hits you absorbed", shortfall: "the units it is short of the line facing it", shaken: "its shaken units" } as Record<string, string>)[of];
    return `${ws} equal to ${v.times > 1 ? `${v.times} times ` : ""}${what}${v.plus ? `, plus ${v.plus}` : ""}`;
  };
  const you = e.who === "self", spotName = (t: Obj) => (typeof t === "object" ? `each tile tagged "${words(t.tag)}"` : ({ here: "this tile", nearActive: "a tile next to the active flank", nearAny: "a tile next to any flank" } as Record<string, string>)[t] ?? label(choices.tile(), t)), at = () => spotName(e.tile);
  const part = (xs: Effect[]) => say(xs).replace(/\.$/, "").replace(/^./, (c) => c.toLowerCase());
  const extra = () => `${e.destroy ? ". Units that take a hit are removed" : ""}${e.pierce ? ". A barricade that falls also leaves its unit shaken" : ""}`;
  switch (e.do as Effect["do"]) {
    case "hit": return e.single ? `apply ${some(e.amount, "hit")} to one unit in ${row()} ${spot()}` : `apply ${some(e.amount, "hit")} to ${row()} ${spot()}${extra()}`;
    case "roll": return `roll ${some(e.dice, "battle die", "battle dice")}. ${e.as === "removal" ? "Remove a unit for each hit from" : "Apply hits to"} ${row()} ${spot()}${e.bonus ? `, with ${plural(e.bonus, "extra hit")}` : ""}${e.woe === "none" ? ". Ignore Woe" : e.woe === "removes" ? ". Each Woe removes an attacking unit" : e.woe ? `. Apply Woe to ${sideName(e.woe)} units` : ""}${e.noDoubles ? ". Ignore double hits" : ""}${extra()}`;
    case "addUnits": return `add ${some(e.amount, e.shaken ? "shaken unit" : "unit")} to ${row()} ${spot()}`;
    case "removeUnits": return `remove ${some(e.amount, "unit")} from ${row()} ${spot()}`;
    case "shakeUnits": return `shake ${some(e.amount, "unit")} in ${row()} ${spot()}${e.discount ? ". They add no combat strength this battle" : ""}`;
    case "refreshUnits": return `refresh ${some(e.amount, "unit")} in ${row()} ${spot()}`;
    case "token": { const less = typeof e.amount === "number" && e.amount < 0; return `${less ? "remove" : "add"} ${some(less ? -e.amount : e.amount, `${e.token} token`)} ${less ? "from" : "to"} ${row()} ${spot()}`; }
    case "removeTokens": return `remove ${e.amount >= 20 ? "any number of" : `up to ${e.amount}`} ${e.tokens.join(", ")} tokens ${e.where === "here" ? "on this tile" : "from any flanks"}`;
    case "moveTokens": return `move up to ${plural(e.amount, `${e.token} token`)} to other lines on this tile`;
    case "commandPower": return `the ready ${S()} commander ${spot()} uses their power`;
    case "rollCheck": return `roll ${some(e.dice, "battle die", "battle dice")}. ${e.results.map((x: Obj) => `${x.min}+ hits: ${part(x.effects) || "nothing"}`).join(". ")}`;
    case "at": return `${e.times > 1 ? `on each of ${e.times} different flanks` : place(e.where)}: ${part(e.effects)}`;
    case "rollLine": return "roll the skirmish die";
    case "asHero": return `a hero there may act: ${part(e.effects)}`;
    case "discardFor": return `for each extra card you use${e.most ? ` (up to ${e.most})` : ""}: ${part(e.effects)}`;
    case "nextCard": return e.later ? "after that unit card, reveal another from the same deck" : "reveal another unit card";
    case "pickCard": return `look at the next ${e.from} unit cards. Reveal 1 and discard the rest`;
    case "cancelCard": return "ignore that unit card";
    case "retarget": return e.line === "any" ? "that card's hits may go to any units on the defending side" : "choose which line that card targets";
    case "fightRule": return ({ woeHits: "each Woe during this fight also counts as a hit", noWoe: "ignore Woe during this fight", moreDice: `add ${e.amount ?? 1} battle dice to this fight's rolls`, destroy: `remove any ${sideName(e.side)} units that take a hit during this fight` } as Record<string, string>)[e.rule];
    case "battleRule": return ({ ties: `${sideName("alliance")} wins ties this battle`, attack: `${sideName("alliance")} attacks on every line where it has units`, raise: `each ${sideName("enemy")} unit removed this battle adds a shaken ${sideName("alliance")} unit here`, skip: "skip the battle" } as Record<string, string>)[e.rule];
    case "shareHeal": return `heroes on this tile recover up to ${e.amount} stress in total`;
    case "removeCard": return `remove 1 of your ${e.not ? `non-${e.not.toUpperCase()} ` : e.ability ? `${e.ability.toUpperCase()} ` : ""}ability cards from the game`;
    case "place": return e.who === "other" ? "place another hero on this tile" : `place yourself${e.bring ? " and up to one hero on your tile" : ""} on ${({ any: "any tile", battle: "any battle tile", wilderness: "any wilderness tile", wildernessBattle: "any wilderness battle tile", here: "this tile" } as Record<string, string>)[e.to]}${e.within ? ` up to ${e.within} tiles away` : ""}${e.then?.length ? `. There, ${part(e.then)}` : ""}`;
    case "remoteEncounter": return "this turn you may use encounters on any tile without a champion";
    case "succeed": return `automatically succeed at a ${e.ability.toUpperCase()} conflict or encounter on your tile`;
    case "gainHonor": return `put ${plural(e.amount, "honor card")} into play`;
    case "setDice": return `set up to ${plural(e.amount, "die").replace("dies", "dice")} to ${e.to.map((x: "hit") => FACE_NAME[x]).join(" or ")}`;
    case "changeDice": return `change every ${FACE_NAME[e.from as "hit"]} to ${FACE_NAME[e.to as "hit"]}`;
    case "doubleWoe": return "each Woe counts twice";
    case "moveChampion": return `move ${label(choices.champion(), e.champion)} to ${at()}`;
    case "drawAgain": return `ignore this card's battle and reveal another event${e.remove ? ". This card leaves the game" : ""}`;
    case "orderEvents": return `look at the next ${e.from} events and put them back in any order`;
    case "commander": return `${e.set === "ready" ? "refresh" : "shake"} the ${sideName(e.side)} commander ${spot()}`;
    case "ignoreShaken": return `shaken units in ${row()} ${spot()} don't count this battle`;
    case "keepTactics": return `${sideName(e.side)} tactic tokens are kept this battle`;
    case "stress": return typeof e.amount === "number" && e.amount < 0 ? `${hero()} recover${you ? "" : "s"} ${e.amount <= -20 ? "all" : -e.amount} stress` : `${hero()} take${you ? "" : "s"} ${some(e.amount, "stress", "stress")}`;
    case "returnCards": return `${hero()} return${you ? "" : "s"} ${e.amount >= 20 ? "every used card" : plural(e.amount, `used ${e.not ? `non-${e.not.toUpperCase()} ` : ""}card`)}`;
    case "drawEquipment": return `${hero()} draw${you ? "" : "s"} ${plural(e.amount, "equipment card")}`;
    case "pickEquipment": return `${hero()} draw${you ? "" : "s"} ${e.from} equipment cards and keep${you ? "" : "s"} 1`;
    case "gainActions": return `gain ${plural(e.amount, "action")}`;
    case "step": return `${hero()} move${you ? "" : "s"} ${e.amount > 1 ? `up to ${e.amount} tiles` : "1 tile"} without using an action`;
    case "moveHero": return `place ${you ? "yourself" : hero()} at ${at()}`;
    case "moveSilently": return `this turn you ${e.stops ? "" : "pass stop tiles and "}leave champions without stress`;
    case "addDice": return `roll ${e.amount} more ${e.amount === 1 ? "die" : "dice"}`;
    case "rerollDice": return `reroll up to ${e.amount} dice`;
    case "ignoreDice": return `ignore up to ${e.amount} dice`;
    case "addHits": return e.amount === "halfStress" ? "add hits equal to half your stress, rounded up" : `add ${plural(e.amount, "hit")}`;
    case "champion": return e.champion === null ? `remove every champion from ${at()}` : `${e.champion === "random" ? "a random champion" : label(choices.champion(), e.champion)} appears at ${at()}`;
    case "defeatChampion": return `defeat a champion${e.difficulty ? ` of difficulty ${e.difficulty}` : ""} on ${e.anywhere ? "any" : "your"} tile${e.stress ? ". Take stress equal to its difficulty" : ""}`;
    case "warEngines": return "every war engine acts";
    case "warEngine": return e.engine ? `place ${label(choices.engine(), e.engine)} at ${at()}` : `remove the war engine at ${at()}`;
    case "activeFlank": return `${typeof e.where === "object" && "tile" in e.where ? label(choices.tile(), e.where.tile) : place(e.where).replace(/^on /, "").replace(/^there$/, "that flank")} becomes the active flank`;
    case "stopToken": return `${e.on ? "add a stop to" : "remove the stop from"} ${at()}`;
    case "wilderness": return `${at()} ${e.on ? "becomes" : "is no longer"} wilderness`;
    case "flag": return e.set !== undefined ? `set "${words(e.flag)}" to ${e.set}` : `add ${some(e.add ?? 0, "point")} to "${words(e.flag)}"`;
    case "keyMoment": return "advance the key moment";
    case "addEvent": return e.discard ? `put ${label(choices.event(), e.event)} in the event discard pile, if it isn't in play` : `shuffle ${label(choices.event(), e.event)} into the event deck`;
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
