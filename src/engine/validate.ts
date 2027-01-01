// Checks an untrusted pack and reports every problem with its location, e.g. "events[2].now[0].side: must be ...".
import { ABILITIES, COUNTS, FACES, FLANKS, LINES, LINE_REFS, SIDES, TERRAINS, TIERS, TIMINGS, WHERES, WHOS, type Pack } from "./types";
import { LINE_NAME, MAX_KEY_MOMENT, cap, championsOf, rulesFor, startTiles, unitDeck } from "./rules";

type Check = (v: unknown, at: string, c: Run) => void;
interface Run { errors: string[]; refs: { kind: string; id: string; at: string }[] }
const err = (c: Run, at: string, m: string) => { if (c.errors.length < 100) c.errors.push(`${at || "pack"}: ${m}`); };

const str: Check = (v, at, c) => { if (typeof v !== "string" || v.length > 2000) err(c, at, "must be text (up to 2000 characters)"); };
const bool: Check = (v, at, c) => { if (typeof v !== "boolean") err(c, at, "must be true or false"); };
const ID = /^[a-z][a-z0-9-]{0,49}$/;
const id: Check = (v, at, c) => { if (typeof v !== "string" || !ID.test(v) || v === "constructor" || v === "here" || v === "random") err(c, at, "must be an id: lowercase letters, digits and dashes, starting with a letter"); };
const int = (lo: number, hi: number): Check => (v, at, c) => { if (!Number.isInteger(v) || (v as number) < lo || (v as number) > hi) err(c, at, `must be a whole number from ${lo} to ${hi}`); };
const num = (lo: number, hi: number): Check => (v, at, c) => { if (typeof v !== "number" || !(v >= lo && v <= hi)) err(c, at, `must be a number from ${lo} to ${hi}`); };
const one = (xs: readonly unknown[]): Check => (v, at, c) => { if (!xs.includes(v)) err(c, at, `must be one of: ${xs.join(", ")}`); };
const ref = (kind: string): Check => (v, at, c) => { const n = c.errors.length; id(v, at, c); if (c.errors.length === n) c.refs.push({ kind, id: v as string, at }); };
const list = (item: Check, min = 0, max = 200): Check => (v, at, c) => {
  if (!Array.isArray(v)) return err(c, at, "must be a list");
  if (v.length < min || v.length > max) err(c, at, `must have ${min} to ${max} entries`);
  v.slice(0, max).forEach((x, i) => item(x, `${at}[${i}]`, c));
};
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** Keys ending in "?" are optional. Unknown keys are errors, which catches typos. */
const obj = (shape: Record<string, Check>): Check => (v, at, c) => {
  if (!isObj(v)) return err(c, at, "must be an object");
  const known = new Set(Object.keys(shape).map((k) => k.replace("?", "")));
  for (const k of Object.keys(v)) if (!known.has(k)) err(c, at, `unknown field "${k}"`);
  for (const [k, check] of Object.entries(shape)) {
    const name = k.replace("?", "");
    if (!Object.hasOwn(v, name)) { if (!k.endsWith("?")) err(c, at, `missing "${name}"`); }
    else check(v[name], at ? `${at}.${name}` : name, c);
  }
};
/** An object whose keys are ids. */
const record = (kind: string, item: Check): Check => (v, at, c) => { if (!isObj(v)) return err(c, at, "must be an object"); for (const [k, x] of Object.entries(v)) { ref(kind)(k, at, c); item(x, `${at}.${k}`, c); } };
const later = (f: () => Check): Check => (v, at, c) => (at.length > 600 ? err(c, at.slice(0, 80), "is nested too deeply") : f()(v, at, c));

const ability = one(ABILITIES), side = one(SIDES), line = one(LINES), lineRef = one(LINE_REFS);
const who = one(WHOS), result = one(["win", "hold", "loss"]), tile = ref("tile");
const where: Check = (v, at, c) => (isObj(v) ? obj("flank" in v ? { flank: one(FLANKS) } : "tag" in v ? { tag: id } : { tile: ref("battle tile") })(v, at, c) : one(WHERES)(v, at, c));

const cond: Check = later(() => (v, at, c) => {
  if (!isObj(v)) return err(c, at, "must be a condition");
  const n = int(0, 999);
  const shape: Record<string, Check> | null =
    "all" in v ? { all: list(cond, 1, 20) } : "any" in v ? { any: list(cond, 1, 20) } : "not" in v ? { not: cond } :
    "wilderness" in v ? { wilderness: one([true]) } : "flag" in v ? { flag: id, gte: n } : "keyMoment" in v ? { keyMoment: int(0, MAX_KEY_MOMENT) } :
    "defeated" in v ? { defeated: n } : "round" in v ? { round: n } : "heroAt" in v ? { heroAt: tile, gte: n } : "heroAtTag" in v ? { heroAtTag: id } : "tag" in v ? { tag: id } : "activeTag" in v ? { activeTag: id } : "champion" in v ? { champion: ref("champion") } :
    "commander" in v ? { commander: side, is: one(["ready", "shaken"]) } : "commandersReady" in v ? { commandersReady: side } : "shaken" in v ? { shaken: side } : "fire" in v ? { fire: side } :
    "changed" in v ? { changed: one([true]) } : "stress" in v ? { stress: n } : "attack" in v ? { attack: side, "line?": line } :
    "tile" in v ? { tile, controlledBy: side } : "controlled" in v ? { controlled: side, gte: n } : null;
  if (!shape) return err(c, at, "must be a known condition, such as flag, keyMoment, controlled, commander, all, any or not");
  obj(shape)(v, at, c);
});

const amount = int(1, 20), delta = int(-20, 20), lineTarget = { side, line: lineRef, where, "having?": obj({ "min?": int(0, 20), "max?": int(0, 20) }) };
/** A number, or something counted during play. */
const amountOr = (n: Check): Check => (v, at, c) => {
  if (typeof v === "number") return n(v, at, c);
  if (isObj(v)) return obj("flag" in v ? { flag: id } : { of: one(COUNTS), "times?": delta, "plus?": delta })(v, at, c);
  if (!(COUNTS as readonly unknown[]).includes(v)) err(c, at, `must be a number or one of: ${COUNTS.join(", ")}`);
};
const spot: Check = (v, at, c) => { if (isObj(v)) obj({ tag: id })(v, at, c); else if (v !== "here" && v !== "nearActive" && v !== "nearAny") tile(v, at, c); };
const many = later(() => effects), counted = { ...lineTarget, amount: amountOr(amount) }, tokenKind = one(["tactic", "barricade", "fire"]);
const EFFECTS: Record<string, Record<string, Check>> = {
  hit: { ...counted, "destroy?": bool, "pierce?": bool, "single?": bool },
  roll: { ...lineTarget, dice: amountOr(amount), "bonus?": int(0, 20), "woe?": one(["none", "removes", ...SIDES]), "as?": one(["hits", "removal"]), "noDoubles?": bool, "destroy?": bool, "pierce?": bool },
  addUnits: { ...counted, "shaken?": bool }, refreshUnits: counted, removeUnits: counted, ignoreShaken: lineTarget, shakeUnits: { ...counted, "discount?": bool },
  token: { ...lineTarget, token: tokenKind, amount: amountOr(delta) },
  removeTokens: { tokens: list(tokenKind, 1, 3), amount, where: one(["here", "choose"]) }, moveTokens: { token: tokenKind, amount },
  at: { where: (v, at, c) => (isObj(v) && "champion" in v ? obj({ champion: ref("champion") })(v, at, c) : where(v, at, c)), effects: many, "times?": int(2, 5) },
  commandPower: { side, where }, rollCheck: { dice: amountOr(amount), results: list(obj({ min: int(0, 20), effects: many }), 1, 10) },
  nextCard: { "later?": bool }, pickCard: { from: int(1, 6) }, cancelCard: {}, retarget: { line: one(["choose", "any"]) },
  fightRule: { rule: one(["woeHits", "noWoe", "moreDice", "destroy"]), "amount?": amount, "side?": side }, battleRule: { rule: one(["ties", "attack", "raise", "skip"]) },
  shareHeal: { amount }, removeCard: { "ability?": ability, "not?": ability }, discardFor: { effects: many, "most?": amount }, asHero: { effects: many }, rollLine: {},
  place: { who: one(["self", "other"]), to: one(["any", "battle", "wilderness", "wildernessBattle", "here"]), "within?": amount, "bring?": bool, "then?": many },
  remoteEncounter: {}, succeed: { ability }, gainHonor: { amount: int(1, 5) },
  setDice: { amount, to: list(one(FACES), 1, 4) }, changeDice: { from: one(FACES), to: one(FACES) }, doubleWoe: {},
  moveChampion: { champion: ref("champion"), tile: spot }, drawAgain: { "remove?": bool }, orderEvents: { from: int(2, 6) },
  commander: { side, set: one(["ready", "shaken"]), where },
  stress: { who, amount: amountOr(delta) }, returnCards: { who, amount, "not?": ability }, drawEquipment: { who, amount: int(1, 5) },
  gainActions: { amount: int(-10, 10) }, moveHero: { who, tile }, step: { who, "amount?": amount },
  addDice: { amount }, rerollDice: { amount }, addHits: { amount: (v, at, c) => { if (v !== "halfStress") amount(v, at, c); } }, ignoreDice: { amount }, moveSilently: { "stops?": bool }, defeatChampion: { "champion?": ref("champion"), "anywhere?": bool, "difficulty?": amount, "stress?": bool }, pickEquipment: { who, from: int(2, 6) },
  activeFlank: { where },
  warEngine: { tile, engine: (v, at, c) => { if (v !== null) ref("war engine")(v, at, c); } }, warEngines: {},
  champion: { tile: spot, champion: (v, at, c) => { if (v !== null && v !== "random") ref("champion")(v, at, c); } },
  stopToken: { tile: (v, at, c) => { if (v !== "here") tile(v, at, c); }, on: bool }, wilderness: { tile: (v, at, c) => { if (v !== "here") tile(v, at, c); }, on: bool, "limit?": amount }, keepTactics: { side }, special: { id }, flag: { flag: id, "add?": amountOr(int(-999, 999)), "set?": int(-999, 999) },
  addEvent: { event: ref("event"), "discard?": bool }, keyMoment: {},
  choose: { "by?": one(["enemy", "heroes"]), prompt: str, options: list(obj({ label: str, effects: later(() => effects) }), 1, 10) },
  if: { when: cond, then: later(() => effects), "else?": later(() => effects) },
  log: { text: str }, end: { "result?": result, "text?": str },
};
const effect: Check = (v, at, c) => {
  const name = isObj(v) ? v.do : undefined;
  if (typeof name !== "string" || !Object.hasOwn(EFFECTS, name)) return err(c, at, `"do" must be one of: ${Object.keys(EFFECTS).join(", ")}`);
  obj({ do: str, ...EFFECTS[name] })(v, at, c);
};
const effects: Check = list(effect, 0, 30);

const rules: Check = obj({
  "actionsPerTurn?": int(1, 20), "maxStress?": int(1, 30), "minHeroes?": int(1, 8), "maxHeroes?": int(1, 8),
  "lineCapacity?": int(1, 20), "fireSpaces?": int(1, 20), "respiteAmount?": int(0, 10), "heroesAbsorb?": bool, "championLeaveStress?": int(0, 10),
  "battleDie?": list(one(FACES), 1, 20), "skirmishDie?": list(obj({ line, commander: bool }), 1, 20), "tacticTokens?": one(["persist", "spent"]), "startingTactics?": int(0, 20), "advanceUnits?": int(0, 3),
});
const card = { id, name: str, text: str, timing: one(TIMINGS), "only?": one(["champion", "skirmish", "all-out"]), effects };
const index: Check = (v, at, c) => { if (typeof v !== "string" || !/^[A-Z]?\d{1,3}$/.test(v)) err(c, at, "must be a card number such as 12, C7 or W3"); };
const small = int(0, 20);
const setup: Check = (v, at, c) => {
  const l = obj({ "ready?": small, "shaken?": small, "barricade?": small, "tactic?": small, "fire?": small, "slots?": list(one(["", "r", "s", "R", "S", "f"]), 0, 20) });
  obj({ "infantry?": l, "missile?": l, "mounted?": l })(v, at, c);
};
const scenario = obj({
  id, name: str, intro: str, "tier?": one(TIERS), "rules?": rules, "goal?": str, start: (v, at, c) => (Array.isArray(v) ? list(tile, 1, 30) : tile)(v, at, c), activeFlank: ref("battle tile"),
  tiles: list(obj({
    id, name: str, x: num(0, 20), y: num(0, 20), "rotate?": num(-180, 180), "shape?": one(["trapezoid", "hexagon"]), "terrain?": one(TERRAINS), kind: one(["battle", "adventure"]), "stop?": bool, "wilderness?": bool, "tags?": list(str), "champion?": (v, at, c) => (Array.isArray(v) ? list(ref("champion"), 0, 10) : ref("champion"))(v, at, c), "warEngine?": ref("war engine"), "flank?": one(FLANKS),
    "power?": obj({ name: str, text: str, ability, cost: int(1, 10), effects }),
    "objectives?": list(obj({ id, name: str, text: str, ability, kind: one(["conflict", "examine"]), difficulty: int(1, 20), effects, "repeatable?": bool, "requires?": cond })),
    "battle?": obj({ alliance: setup, enemy: setup, commanders: list(ref("commander")), neighbors: list(ref("battle tile")) }),
  }), 1, 60),
  paths: list(obj({ a: tile, b: tile, "road?": bool, "enemySide?": bool }), 0, 300),
  events: list(obj({ event: ref("event"), count: int(1, 20) }), 1),
  keyMoments: list(obj({ text: str, effects }), 0, MAX_KEY_MOMENT),
  "honor?": list(ref("honor card"), 0, 200), "reputation?": ref("honor card"),
  "hands?": record("class", record("ability card", int(-20, 20))), "withoutEquipment?": list(ref("equipment")),
  "special?": list(obj({ id, text: str, effects })),
  "triggers?": list(obj({ when: cond, effects })), "outcomes?": list(obj({ when: cond, result, text: str })),
});
const tierCard = obj({ "mastered?": list(ability, 0, 6), hand: list(ref("ability card"), 0, 20), powers: list(obj({ ...card, ability }), 0, 10) });
const pack = obj({
  format: one([1]), id, name: str, "sideNames?": obj({ alliance: str, enemy: str }), "rules?": rules,
  "honor?": list(obj({ ...card, ability, kind: one(["medal", "reputation"]) }), 0, 100), abilityCards: list(obj({ ...card, ability }), 1), equipment: list(obj(card)),
  classes: list(obj({ id, name: str, mastered: list(ability, 0, 6), hand: list(ref("ability card"), 0, 20), powers: list(obj({ ...card, ability }), 0, 10), "veteran?": tierCard, "legendary?": tierCard }), 1),
  commanders: list(obj({ id, "index?": index, name: str, "tier?": one(TIERS), side, text: str, effects, "refresh?": obj({ ability, cost: int(1, 10) }) })),
  champions: list(obj({ id, name: str, ability, difficulty: int(1, 20) })),
  "warEngines?": list(obj({ id, "index?": index, name: str, "tier?": one(TIERS), text: str, crewed: effects, "uncrewed?": effects })),
  unitCards: list(obj({ id, "name?": str, side, line, tier: one(TIERS), count: int(1, 20), text: str, effects, "scenarios?": list(ref("scenario"), 1) }), 1, 300),
  events: list(obj({ id, "index?": index, name: str, text: str, now: effects, battle: one(["skirmish", "all-out", "none", "draw-again"]), "keyMoment?": bool, "noCommanders?": bool, "remove?": bool, "pickFace?": bool, "battleAt?": where, "before?": effects, "after?": effects }), 1),
  scenarios: list(scenario, 1, 50),
});

/** Returns a list of problems; an empty list means the pack is safe to play. */
export function validatePack(input: unknown): string[] {
  const c: Run = { errors: [], refs: [] };
  pack(input, "", c);
  if (c.errors.length) return c.errors; // cross-checks need a well-formed pack
  const p = input as Pack;

  const ids = (label: string, xs: { id: string }[]) => {
    const set = new Set<string>();
    for (const x of xs) set.has(x.id) ? err(c, label, `duplicate id "${x.id}"`) : set.add(x.id);
    return set;
  };
  const global: Record<string, Set<string>> = {
    "ability card": ids("abilityCards", p.abilityCards), champion: ids("champions", p.champions),
    commander: ids("commanders", p.commanders), event: ids("events", p.events), scenario: ids("scenarios", p.scenarios), "war engine": ids("warEngines", p.warEngines ?? []), "honor card": ids("honor", p.honor ?? []), class: new Set(p.classes.map((x) => x.id)), equipment: new Set(p.equipment.map((x) => x.id)),
  };
  ids("classes", p.classes); ids("unitCards", p.unitCards);
  ids("abilityCards + equipment + honor", [...p.abilityCards, ...p.equipment, ...(p.honor ?? [])]);
  p.classes.forEach((k, i) => ids(`classes[${i}].powers`, [...k.powers, ...(k.veteran?.powers ?? []), ...(k.legendary?.powers ?? [])]));

  const tiles = p.scenarios.map((s) => ({ tile: new Set(s.tiles.map((t) => t.id)), "battle tile": new Set(s.tiles.filter((t) => t.battle).map((t) => t.id)) }));
  for (const r of c.refs) {
    if (r.kind !== "tile" && r.kind !== "battle tile") { if (!global[r.kind].has(r.id)) err(c, r.at, `no ${r.kind} called "${r.id}"`); continue; }
    // A tile named by a shared card or event must exist in every scenario that could use it.
    const own = /^scenarios\[(\d+)\]/.exec(r.at);
    const cardAt = /^unitCards\[(\d+)\]/.exec(r.at);
    const eventAt = /^events\[(\d+)\]/.exec(r.at);
    p.scenarios.forEach((s, i) => {
      if (own && Number(own[1]) !== i) return;
      if (cardAt && !(p.unitCards[Number(cardAt[1])].scenarios ?? [s.id]).includes(s.id)) return;
      if (eventAt) {
        const ev = p.events[Number(eventAt[1])].id;
        if (!s.events.some((e) => e.event === ev) && !JSON.stringify(p).includes(`"do":"addEvent","event":"${ev}"`)) return;
      }
      if (!tiles[i][r.kind as "tile"].has(r.id)) err(c, r.at, `scenario "${s.id}" has no ${r.kind} called "${r.id}"`);
    });
  }

  const eachEffect = (at: string, v: unknown, inDice: boolean) => {
    if (Array.isArray(v)) return v.forEach((x) => eachEffect(at, x, inDice));
    if (!isObj(v)) return;
    const diceOnly = ["addDice", "rerollDice", "addHits", "ignoreDice", "setDice", "changeDice", "doubleWoe"].includes(v.do as string);
    const amounts = [v.amount, v.dice].map((x) => (isObj(x) ? x.of : x));
    if (diceOnly && !inDice) err(c, at, `"${v.do}" only works on afterDice cards and powers`);
    if ((v.do === "roll" || v.do === "rollCheck") && inDice) err(c, at, '"roll" can\'t be used while other dice are being resolved');
    if (amounts.some((x) => x === "strengthDifference" || x === "attackers") && at !== "unitCards" && !at.endsWith("special")) err(c, at, '"strengthDifference" and "attackers" only work on unit cards');
    Object.values(v).forEach((x) => eachEffect(at, x, inDice));
  };
  const cards = [...p.abilityCards, ...p.equipment, ...(p.honor ?? []), ...p.classes.flatMap((k) => [...k.powers, ...(k.veteran?.powers ?? []), ...(k.legendary?.powers ?? [])])];
  for (const k of cards) eachEffect(`card "${k.id}"`, k.effects, k.timing === "afterDice");
  for (const [name, v] of Object.entries({ commanders: p.commanders, champions: p.champions, warEngines: p.warEngines ?? [], unitCards: p.unitCards, events: p.events, scenarios: p.scenarios.map(({ special: _, ...rest }) => rest), "scenario special": p.scenarios.map((s) => s.special ?? []) })) eachEffect(name, v, false);

  p.scenarios.forEach((s, i) => {
    const at = `scenarios[${i}]`, r = rulesFor(p, s);
    ids(`${at}.tiles`, s.tiles);
    if (s.tiles.length > 1 && !s.paths.length) err(c, at, "needs paths between its tiles");
    s.tiles.filter((t, n) => t.flank && s.tiles.findIndex((x) => x.flank === t.flank) < n).forEach((t) => err(c, `${at} tile "${t.id}"`, `another tile already holds the ${t.flank!.replace("-", " ")} flank token`));
    ids(`${at}.special`, s.special ?? []);
    for (const sd of SIDES) for (const l of LINES) if (!unitDeck(p, s, sd, l).length) err(c, at, `there are no ${cap(sd)} ${LINE_NAME[l]} unit cards for this scenario's tier`);
    if (s.events.every((e) => p.events.find((x) => x.id === e.event)?.battle === "draw-again")) err(c, at, "every event in the deck reveals another, so drawing would never end");
    if (r.minHeroes > r.maxHeroes) err(c, at, "the fewest heroes is larger than the most heroes");
    if (!s.tiles.some((t) => t.id === s.activeFlank)) return;
    for (const t of s.tiles) {
      const here = `${at} tile "${t.id}"`;
      if ((t.kind === "battle") !== !!t.battle) err(c, here, 'battle tiles need a "battle" section, and adventure tiles can\'t have one');
      if (t.battle && (championsOf(t).length || t.warEngine)) err(c, here, "champions and war engines can only be on adventure tiles");
      if (t.flank && !t.battle) err(c, here, "only battle tiles can hold a flank token");
      if (t.stop && t.wilderness) err(c, here, "a tile can't be both stop and wilderness");
      ids(`${here} objectives`, t.objectives ?? []);
      if (!t.battle) continue;
      for (const sd of SIDES) {
        if (!LINES.some((l) => t.battle![sd][l]?.ready)) err(c, here, `${cap(sd)} starts with no ready units, so the flank would fall at once`);
        for (const l of LINES) {
          const u = t.battle[sd][l];
          if (u && (u.ready ?? 0) + (u.shaken ?? 0) > r.lineCapacity - (u.fire ?? 0) * r.fireSpaces) err(c, here, `${cap(sd)} ${LINE_NAME[l]} has more units than spaces`);
          const n = (u?.ready ?? 0) + (u?.shaken ?? 0);
          if ((u?.barricade ?? 0) > n) err(c, here, `${cap(sd)} ${LINE_NAME[l]} has more barricades than units`);
          if (u?.tactic && !n) err(c, here, `${cap(sd)} ${LINE_NAME[l]} has a tactic token but no units`);
        }
      }
    }
    // Every tile should be reachable from the start.
    const seen = new Set(startTiles(s));
    for (let grew = true; grew;) { grew = false; for (const e of s.paths) if (seen.has(e.a) !== seen.has(e.b)) { seen.add(e.a).add(e.b); grew = true; } }
    for (const t of s.tiles) if (!seen.has(t.id)) err(c, at, `tile "${t.id}" can't be reached from the start`);
  });
  return c.errors;
}
