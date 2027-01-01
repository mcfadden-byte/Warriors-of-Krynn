import { describe, expect, it } from "vitest";
import demo from "../packs/demo.json";
import { addHero, createGame, publicView, reduce } from "../src/engine/engine";
import { attackerOf, byId, classAt, reachable, test as condition, tileOf, unitDeck, units } from "../src/engine/rules";
import { LINES, type HonorDef, type PowerDef } from "../src/engine/types";
import type { Action, Effect, Face, GameState, Line, Pack, Side, UnitCardDef } from "../src/engine/types";
import { upgrade } from "../src/engine/migrate";
import { withSideNames } from "../src/engine/localize";
import { entries, search } from "../src/client/encyclopedia";
import { paint, suggest } from "../src/engine/lines";
import { addCards } from "../src/engine/merge";
import { builtIn, withCards } from "../src/engine/library";
import { validatePack } from "../src/engine/validate";

const base = demo as unknown as Pack;
const party = [["f", "fighter"], ["w", "wizard"], ["c", "cleric"]].map(([id, classId]) => ({ id, name: id, classId }));

/** A pack whose dice always show the given face, so results are exact. */
function rigged(face: Face, edit?: (p: Pack) => void): Pack {
  const p = structuredClone(base);
  p.rules = { battleDie: [face], skirmishDie: [{ line: "infantry", commander: false }] };
  edit?.(p);
  return p;
}
function start(p: Pack, edit?: (s: GameState) => void): GameState {
  const s = createGame({ ...p, rules: { ...p.rules, startingTactics: 0 } }, "three-crossings", party, [1, 2, 3, 4]);
  edit?.(s);
  return s;
}
const acting = (p: Pack, edit?: (s: GameState) => void) => start(p, (s) => { s.turn.phase = "action"; s.turn.actions = 4; s.turn.event = "probe-west"; edit?.(s); });
const run = (p: Pack, s: GameState, ...steps: [string, Action][]) => steps.reduce((x, [h, a]) => reduce(p, x, h, a), s);
/** Puts new units wherever the game suggests. */
const placed = (p: Pack, s: GameState): GameState => {
  while (s.prompt?.kind === "units") { const q = s.prompt; s = reduce(p, s, q.heroes[0], { type: "placeUnits", spaces: suggest(s.rules, line(s, q.target.tile, q.target.side, q.target.line), q.ready + q.shaken) }); }
  return s;
};
const uid = (s: GameState, hero: string, card: string) => s.heroes.find((h) => h.id === hero)!.hand.find((c) => c.card === card)!.uid;
const line = (s: GameState, tile: string, side: "alliance" | "enemy", l: Line) => tileOf(s, tile).lines![side][l];

describe("turns and movement", () => {
  it("runs event, action and gives 4 actions", () => {
    const s = start(base, (g) => { g.secret.events = ["lull"]; });
    const t = reduce(base, s, "f", { type: "drawEvent" });
    expect(t.turn).toMatchObject({ phase: "action", actions: 4 });
    expect(() => reduce(base, s, "w", { type: "drawEvent" })).toThrow(/turn/);
    expect(s.turn.phase).toBe("event"); // the old state is untouched
  });
  it("moves any distance along roads, but only one step off-road", () => {
    const r = reachable(base, start(base), "camp");
    expect([...r.keys()].sort()).toEqual(["crossroads", "ford", "mill", "tomb", "west-bank", "woods"]);
  });
  it("stops at stop tiles and charges stress for leaving a champion", () => {
    const s = acting(base, (g) => { tileOf(g, "crossroads").stop = true; tileOf(g, "camp").champions = ["grave-stalker"]; });
    expect([...reachable(base, s, "camp").keys()].sort()).toEqual(["crossroads", "tomb", "woods"]);
    const t = reduce(base, s, "f", { type: "move", to: "crossroads" });
    expect(t.heroes[0]).toMatchObject({ tile: "crossroads", stress: 1 });
    expect(t.turn.actions).toBe(3);
  });
});

describe("conflicts and encounters", () => {
  it("gives no equipment for beating an objective's difficulty", () => {
    const p = rigged("double");
    const tile = p.scenarios[0].tiles.find((t) => t.objectives?.some((o) => o.id === "open-tomb"))!;
    tile.objectives!.find((o) => o.id === "open-tomb")!.effects = [];
    tile.champion = [];
    const t = run(p, acting(p, (g) => { const x = g.tiles.find((y) => y.id === tile.id)!; x.champions = []; g.heroes[0].tile = tile.id; }), ["f", { type: "conflict", objective: "open-tomb", actions: 2, cards: [] }], ["f", { type: "pass" }]);
    expect(t.log.join(" ")).toMatch(/Success/);
    expect(t.heroes[0].equipment).toHaveLength(0);
  });
  const p = rigged("hit");
  it("buys dice with actions and cards, uses mastery, and rewards exceeding the difficulty", () => {
    // Cinder Knight: difficulty 3, minus 1 for mastery. 1 base die + 1 action + 1 card = 3 hits.
    const s = acting(p, (g) => { g.heroes[0].tile = "shrine"; });
    const [a, b] = s.heroes[0].hand.filter((c) => c.card === "strength");
    let t = reduce(p, s, "f", { type: "conflict", actions: 1, cards: [a.uid] });
    expect(t.roll!.faces).toHaveLength(3);
    expect(t.prompt).toMatchObject({ kind: "response", heroes: ["f"] });
    t = run(p, t, ["f", { type: "playCard", uid: b.uid }]);
    expect(t.roll!.faces).toHaveLength(4);
    expect(tileOf(t, "shrine").champions).toEqual([]);
    expect(t.heroes[0].equipment).toHaveLength(1);
    expect(t.turn.actions).toBe(2);
  });
  it("turns woe into stress and leaves the champion on a failure", () => {
    const w = rigged("woe");
    let t = reduce(w, acting(w, (g) => { g.heroes[0].tile = "shrine"; }), "f", { type: "conflict", actions: 1, cards: [] });
    t = reduce(w, t, "f", { type: "pass" });
    expect(t.heroes[0].stress).toBe(2);
    expect(tileOf(t, "shrine").champions).toEqual(["cinder-knight"]);
  });
  it("resolves encounters without dice, at reduced cost, each once per turn", () => {
    const s = acting(p, (g) => { g.heroes[0].tile = "crossroads"; g.turn.index = 2; g.heroes[2].tile = "crossroads"; });
    // Cost 4, minus 1 for the cleric's mastery, minus 1 for a discard.
    const t = reduce(p, s, "c", { type: "encounter", target: "objective", id: "escort", cards: [uid(s, "c", "wisdom")] });
    expect(t.turn.actions).toBe(2);
    expect(t.flags.evacuated).toBe(1);
    expect(() => reduce(p, t, "c", { type: "encounter", target: "objective", id: "escort", cards: [] })).toThrow(/same encounter twice/);
    const again = structuredClone(t); tileOf(again, "ford").commanders[0].ready = false; again.heroes[2].tile = "ford"; again.turn.actions = 4;
    expect(tileOf(reduce(p, again, "c", { type: "encounter", target: "commander", id: tileOf(again, "ford").commanders[0].id, cards: [] }), "ford").commanders[0].ready).toBe(true); // a different one is fine
  });
  it("rejects the wrong ability and lets a power be used again with another card", () => {
    const s = acting(p, (g) => { g.heroes[0].tile = "ford"; });
    expect(() => reduce(p, s, "f", { type: "usePower", power: "cleave", uid: uid(s, "f", "dexterity") })).toThrow(/can't be used right now/);
    const w = acting(p, (g) => { g.turn.index = 1; });
    const t = run(p, w, ["w", { type: "usePower", power: "blink", uid: uid(w, "w", "intelligence") }], ["w", { type: "choose", option: 0 }]);
    const u = run(p, t, ["w", { type: "usePower", power: "blink", uid: uid(t, "w", "intelligence") }], ["w", { type: "choose", option: 0 }]);
    expect(u.heroes[1].discard.map((c) => c.card)).toEqual(["intelligence", "intelligence"]);
    expect(u.heroes[1].hand.some((c) => c.card === "intelligence")).toBe(false); // so it can't be used a third time
  });
});

describe("ability cards", () => {
  it("Dexterity moves one tile for no action, not along a whole road, and still pays to leave a champion", () => {
    const s = acting(base, (g) => { tileOf(g, "camp").champions = ["grave-stalker"]; });
    let t = reduce(base, s, "f", { type: "playCard", uid: uid(s, "f", "dexterity") });
    expect(t.prompt?.kind === "choose" && t.prompt.options.map((o) => o.label)).toEqual(["Crossroads", "Sunken Tomb", "Tangled Woods"]);
    t = reduce(base, t, "f", { type: "choose", option: 0 });
    expect(t.heroes[0]).toMatchObject({ tile: "crossroads", stress: 1 });
    expect(t.turn.actions).toBe(4);
  });
  it("Constitution recovers 2 stress for a hero on your tile", () => {
    const s = acting(base, (g) => { g.heroes.forEach((h) => { h.stress = 3; }); });
    const t = run(base, s, ["f", { type: "playCard", uid: uid(s, "f", "constitution") }], ["f", { type: "choose", option: 1 }]);
    expect(t.heroes.map((h) => h.stress)).toEqual([3, 1, 3]);
    s.heroes[0].tile = "mill"; // alone, so there is nothing to choose
    expect(reduce(base, s, "f", { type: "playCard", uid: uid(s, "f", "constitution") }).heroes[0].stress).toBe(1);
  });
  it("Charisma refreshes 2 units, which may be in different lines", () => {
    const s = acting(base, (g) => { g.turn.index = 2; g.heroes[2].tile = "ford"; g.heroes[2].hand = [{ uid: "cha", card: "charisma" }]; for (const l of ["infantry", "missile"] as Line[]) Object.assign(line(g, "ford", "alliance", l), { ready: 1, shaken: 2 }); });
    const t = run(base, s, ["c", { type: "playCard", uid: uid(s, "c", "charisma") }], ["c", { type: "choose", option: 0 }], ["c", { type: "choose", option: 1 }]);
    expect(line(t, "ford", "alliance", "infantry")).toMatchObject({ ready: 2, shaken: 1 });
    expect(line(t, "ford", "alliance", "missile")).toMatchObject({ ready: 2, shaken: 1 });
    expect(t.turn.actions).toBe(4);
  });
});

describe("classes", () => {
  /** One hero of the given class on a tile, holding every ability card. */
  const solo = (p: Pack, classId: string, tile: string, edit?: (s: GameState) => void) => acting(p, (g) => {
    Object.assign(g.heroes[0], { classId, tile, hand: ["str", "dex", "con", "int", "wis", "cha"].map((a) => ({ uid: a, card: p.abilityCards.find((c) => c.ability === a)!.id })) });
    edit?.(g);
  });
  const use = (power: string, card: string): [string, Action] => ["f", { type: "usePower", power, uid: card }];

  it("offers all 12, and lets heroes share one", () => {
    expect(base.classes.map((c) => c.id)).toHaveLength(12);
    const twins = createGame(base, "three-crossings", ["a", "b", "c"].map((id) => ({ id, name: id, classId: "fighter" })), [1, 2, 3, 4]);
    expect(new Set(twins.heroes.flatMap((h) => h.hand.map((c) => c.uid))).size).toBe(12); // separate cards
  });
  it("raises the stress limit with the tier", () => {
    const p = structuredClone(base);
    const max = (tier: "recruit" | "veteran" | "legendary") => { p.scenarios[0].tier = tier; return createGame(p, "three-crossings", party, [1, 2, 3, 4]).rules.maxStress; };
    expect([max("recruit"), max("veteran"), max("legendary")]).toEqual([4, 5, 6]);
  });
  it("Rogue: moves silently and defeats a champion outright", () => {
    let s = solo(base, "rogue", "shrine", (g) => { tileOf(g, "crossroads").stop = true; });
    s = reduce(base, s, "f", { type: "usePower", power: "move-silently", uid: "dex" });
    expect(reachable(base, s, "shrine").get("crossroads")).toBe(0);
    expect(reachable(base, { ...s, heroes: s.heroes }, "camp").has("mill")).toBe(true); // passes the stop tile by road
    s = run(base, s, use("dirty-fighting", "int"));
    expect(tileOf(s, "shrine").champions).toEqual([]);
    expect(s.heroes[0].stress).toBe(2);
  });
  it("Sorcerer: keeps one of three equipment cards, and Fear discounts shaken units", () => {
    let s = solo(base, "sorcerer", "camp");
    const before = s.secret.equipment.length;
    s = run(base, s, use("tides-of-chaos", "con"), ["f", { type: "choose", option: 1 }]);
    expect(s.heroes[0].equipment).toHaveLength(1);
    expect(s.secret.equipment).toHaveLength(before - 3);

    const p = rigged("miss");
    s = solo(p, "sorcerer", "ford", (g) => { g.heroes[0].hand = [{ uid: "cha", card: "charisma" }]; Object.assign(line(g, "ford", "enemy", "infantry"), { ready: 3, shaken: 3 }); g.secret.units.alliance.infantry = ["alliance-infantry-c"]; });
    s = run(p, s, ["f", { type: "endActions" }], use("fear", "cha")); // only one line has shaken units, so nothing is asked
    expect(s.secret.unitDiscard.alliance.infantry).toEqual(["alliance-infantry-c"]); // 5 vs 3, so the Alliance attacks
  });
  it("Cleric: removes a unit and clears a hero's stress", () => {
    const p = rigged("miss");
    let s = solo(p, "cleric", "ford", (g) => { g.heroes[0].stress = 4; });
    s = run(p, s, use("field-medicine", "con"));
    expect(s.heroes[0].stress).toBe(0);
    s.heroes[0].hand = s.heroes[0].hand.filter((c) => c.uid === "wis");
    s = run(p, s, ["f", { type: "endActions" }], use("spiritual-hammer", "wis"), ["f", { type: "choose", option: 1 }]);
    expect(units(line(s, "ford", "enemy", "missile"))).toBe(2);
  });
  it("Barbarian: Rage places more tokens in the wilderness", () => {
    const p = rigged("miss");
    const rage = (tile: string) => {
      let s = solo(p, "barbarian", tile, (g) => { g.activeFlank = tile; g.heroes[0].hand = [{ uid: "str", card: "strength" }]; });
      s = run(p, s, ["f", { type: "endActions" }], use("rage", "str"));
      let n = 0;
      while (s.prompt?.kind === "choose") { n++; s = run(p, s, ["f", { type: "choose", option: 0 }], ["f", { type: "choose", option: 1 }]); }
      return n;
    };
    expect([rage("ford"), rage("east-ridge")]).toEqual([1, 2]);
  });
  it("Ranger: ignores dice after a roll", () => {
    const p = rigged("woe");
    let s = solo(p, "ranger", "shrine", (g) => { g.heroes[0].hand = [{ uid: "wis", card: "wisdom" }]; });
    s = run(p, s, ["f", { type: "conflict", actions: 2, cards: [] }], use("camouflage", "wis"), ["f", { type: "pickDice", dice: [0] }]);
    expect(s.heroes[0].stress).toBe(2); // 3 woe, 1 ignored
  });
});

describe("stress", () => {
  const p = rigged("woe");
  it("forces discards past the maximum, then loses the scenario", () => {
    const s = acting(p, (g) => { const f = g.heroes[0]; f.tile = "shrine"; f.stress = 4; f.hand = f.hand.filter((c) => c.card === "constitution"); });
    let t = reduce(p, s, "f", { type: "conflict", actions: 0, cards: [] });
    expect(t.prompt).toMatchObject({ kind: "overflow", n: 1 });
    t = reduce(p, t, "f", { type: "discard", uid: uid(t, "f", "constitution") });
    expect(t.heroes[0]).toMatchObject({ stress: 4, hand: [], discard: [] }); // lost, not just used
    t = reduce(p, t, "f", { type: "conflict", actions: 0, cards: [] });
    expect(t.over?.result).toBe("loss");
  });
});

describe("battle", () => {
  it("lets the bigger line attack and gives ties to the enemy", () => {
    const s = start(base), t = tileOf(s, "west-bank");
    expect(attackerOf(s, t, "infantry")).toBe("enemy"); // 4 vs 4
    expect(attackerOf(s, t, "missile")).toBe("alliance"); // 3 vs 2
    line(s, "west-bank", "alliance", "infantry").tactic = 1;
    expect(attackerOf(s, t, "infantry")).toBe("alliance");
  });
  const fightWith = (dice: number) => (p: Pack) => {
    p.unitCards = [card("alliance", [{ do: "roll", dice, side: "enemy", line: "infantry", where: "here" }]), card("enemy", [{ do: "roll", dice, side: "alliance", line: "infantry", where: "here" }])];
  };
  it("hits a barricade first, then shakes units, then removes them", () => {
    const p = rigged("double", fightWith(4)); // 8 hits
    let s = acting(p, (g) => { line(g, "ford", "enemy", "infantry").ready = 6; });
    s = run(p, s, ["f", { type: "endActions" }], ["f", { type: "respite", stress: 0, cards: [] }]);
    // 1 barricade, 5 units shaken, 2 removed
    expect(line(s, "ford", "alliance", "infantry")).toMatchObject({ barricade: 0, ready: 0, shaken: 3 });
    expect(s.turn).toMatchObject({ index: 1, phase: "event" });
  });
  it("turns woe against the attacking line", () => {
    const p = rigged("woe", fightWith(2));
    const s = run(p, acting(p), ["f", { type: "endActions" }], ["f", { type: "respite", stress: 0, cards: [] }]);
    expect(line(s, "ford", "enemy", "infantry")).toMatchObject({ ready: 3, shaken: 2 });
  });
  it("lets heroes on the flank absorb hits, and denies them respite", () => {
    const p = rigged("hit", fightWith(3));
    const s = acting(p, (g) => { g.heroes[0].tile = "ford"; g.heroes[0].hand = []; });
    let t = reduce(p, s, "f", { type: "endActions" });
    expect(t.prompt).toMatchObject({ kind: "absorb", n: 3 });
    t = reduce(p, t, "f", { type: "absorb", n: 2 });
    expect(t.heroes[0].stress).toBe(2);
    expect(line(t, "ford", "alliance", "infantry")).toMatchObject({ barricade: 0, ready: 5 });
  });
  it("uses commanders only while they are ready, enemy first", () => {
    const p = rigged("miss", (x) => { x.rules!.skirmishDie = [{ line: "infantry", commander: true }]; });
    const s = acting(p, (g) => { g.activeFlank = "east-ridge"; line(g, "east-ridge", "enemy", "missile").barricade = 0; });
    const t = run(p, s, ["f", { type: "endActions" }], ["f", { type: "respite", stress: 0, cards: [] }]);
    // The Bone Piper shakes Warden Sile before she can shoot.
    expect(tileOf(t, "east-ridge").commanders.find((c) => c.id === "warden-sile")!.ready).toBe(false);
    expect(line(t, "east-ridge", "enemy", "missile")).toMatchObject({ ready: 3, shaken: 0 });
  });
  it("hands over a flank with no ready defenders, moving its token and one unit of each type", () => {
    const p = rigged("miss");
    const s = acting(p, (g) => {
      g.activeFlank = "west-bank";
      for (const l of LINES) Object.assign(line(g, "west-bank", "alliance", l), { ready: 0, shaken: 1 });
      line(g, "west-bank", "enemy", "infantry").ready = 3; line(g, "ford", "enemy", "infantry").ready = 4;
    });
    const before = LINES.map((l) => line(s, "ford", "enemy", l).ready), first = run(p, s, ...endTurn), t = placed(p, first);
    expect(first.prompt).toMatchObject({ kind: "units", heroes: ["enemy"], ready: 1 });
    expect(t.prompt).toBeNull(); // one neighbor, so nothing to choose
    expect(tileOf(t, "west-bank")).toMatchObject({ controlled: "enemy", stop: true, commanders: [], tokens: [] });
    expect(LINES.map((l, i) => line(t, "ford", "enemy", l).ready - before[i])).toEqual([1, 1, 1]);
    expect(line(t, "west-bank", "enemy", "infantry").ready).toBe(2);
    expect(t.activeFlank).toBe("ford");
    expect(tileOf(t, "ford").tokens).toEqual(["ford", "west-bank"]);
    // An event that names the fallen flank now points at the tile holding its token.
    const next = structuredClone(t); next.activeFlank = "east-ridge"; next.secret.events = ["probe-west"];
    expect(reduce(p, next, "w", { type: "drawEvent" }).activeFlank).toBe("ford");
  });
  it("lets the victor choose between neighbors, and full lines take nobody", () => {
    const p = rigged("miss");
    const s = acting(p, (g) => {
      g.activeFlank = "ford"; g.secret.units.alliance.infantry = ["alliance-infantry-a"];
      for (const l of LINES) { line(g, "ford", "enemy", l).ready = 0; line(g, "ford", "alliance", l).ready = l === "infantry" ? 3 : 0; }
      line(g, "west-bank", "alliance", "infantry").ready = 6;
    });
    const t = run(p, s, ...endTurn);
    expect(t.prompt).toMatchObject({ heroes: ["f"], options: [{ label: "West Bank" }, { label: "East Ridge" }] });
    expect(line(reduce(p, t, "f", { type: "choose", option: 0 }), "west-bank", "alliance", "infantry").ready).toBe(6);
    expect(reduce(p, t, "f", { type: "choose", option: 1 }).activeFlank).toBe("east-ridge");
  });
  it("ends when every flank is controlled, using the scenario's outcomes", () => {
    const p = rigged("miss");
    const s = acting(p, (g) => {
      for (const id of ["west-bank", "ford"]) tileOf(g, id).controlled = "alliance";
      g.activeFlank = "east-ridge"; g.secret.units.alliance.infantry = ["alliance-infantry-c"];
      for (const l of ["infantry", "missile", "mounted"] as Line[]) line(g, "east-ridge", "enemy", l).ready = 0;
    });
    const t = run(p, s, ["f", { type: "endActions" }], ["f", { type: "respite", stress: 0, cards: [] }]);
    expect(t.over).toMatchObject({ result: "win", text: "The river line holds." });
  });
});

const card = (side: Side, effects: Effect[]): UnitCardDef => ({ id: `${side}-x`, side, line: "infantry", tier: "recruit", count: 1, text: "", effects });
const endTurn: [string, Action][] = [["f", { type: "endActions" }], ["f", { type: "respite", stress: 0, cards: [] }]];
/** Alliance Infantry attack 5 vs 3 at the Ford, with one known unit card. */
const allied = (effects: Effect[], face: Face = "miss") => rigged(face, (p) => { p.unitCards = [card("alliance", effects)]; });
const stronger = (p: Pack, edit?: (s: GameState) => void) => acting(p, (g) => { line(g, "ford", "enemy", "infantry").ready = 3; edit?.(g); });

describe("unit cards", () => {
  const known = (id: string) => byId(base.unitCards, id).effects;
  it("builds a deck per side and line, adding higher tiers in later scenarios", () => {
    const sc = structuredClone(base.scenarios[0]);
    const size = (side: Side) => unitDeck(base, sc, side, "infantry").reduce((n, c) => n + c.count, 0);
    expect([size("alliance"), size("enemy")]).toEqual([8, 8]);
    sc.tier = "veteran"; expect(size("alliance")).toBe(10);
    sc.tier = "legendary"; expect(size("alliance")).toBe(12);
  });
  it("draws from the attacker's own deck", () => {
    const s = run(base, acting(base, (g) => { g.battle = null; g.rules.skirmishDie = [{ line: "infantry", commander: false }]; g.secret.units.enemy.infantry = ["enemy-infantry-c"]; }), ...endTurn);
    expect(s.secret.unitDiscard.enemy.infantry).toEqual(["enemy-infantry-c"]); // 5 vs 5: the enemy wins ties
    expect(s.secret.unitDiscard.alliance.infantry).toEqual([]);
  });
  it("offers a choice, then a line", () => {
    const p = allied(known("known-1"));
    let s = run(p, stronger(p, (g) => { g.roll = { faces: ["woe"], bonus: 0, label: "old", open: false, use: { kind: "conflict", hero: "f", difficulty: 1, tile: "camp" } }; }), ...endTurn);
    expect(s.prompt).toMatchObject({ kind: "choose", text: expect.stringMatching(/: Choose one$/) });
    expect(s.roll).toBeNull(); // no dice left over from earlier
    const shaken = reduce(p, s, "f", { type: "choose", option: 1 });
    expect(tileOf(shaken, "ford").commanders.find((c) => c.id === "gate-breaker")!.ready).toBe(false);
    s = run(p, s, ["f", { type: "choose", option: 0 }], ["f", { type: "choose", option: 1 }]);
    expect(line(s, "ford", "enemy", "missile")).toMatchObject({ ready: 1, shaken: 2 });
  });
  it("applies hits equal to the strength difference, counting tactic tokens", () => {
    const p = allied(known("known-2"));
    // 5 units + 1 token vs 3 = 3 hits on 3 missile units.
    const s = run(p, stronger(p, (g) => { line(g, "ford", "alliance", "infantry").tactic = 1; }), ...endTurn, ["f", { type: "choose", option: 1 }]);
    expect(line(s, "ford", "enemy", "missile")).toMatchObject({ ready: 0, shaken: 3 });
  });
  it("turns woe on the attacking line even when the card targets another line", () => {
    const p = allied(known("known-3"), "woe");
    const s = run(p, stronger(p), ...endTurn);
    expect(line(s, "ford", "alliance", "infantry")).toMatchObject({ barricade: 0, ready: 3, shaken: 2 });
    expect(line(s, "ford", "enemy", "mounted").ready).toBe(3);
  });
  it("runs the scenario's own rule for special cards", () => {
    const p = allied([{ do: "special", id: "enemy-push" }]);
    p.scenarios[0].special!.find((x) => x.id === "enemy-push")!.effects = [{ do: "champion", tile: "crossroads", champion: "grave-stalker" }];
    expect(tileOf(run(p, stronger(p), ...endTurn), "crossroads").champions).toEqual(["grave-stalker"]);
  });
});

describe("tokens", () => {
  const withTokens = (g: GameState) => { for (const x of ["alliance", "enemy"] as Side[]) for (const l of ["infantry", "missile"] as Line[]) line(g, "ford", x, l).tactic = 1; };
  const tokens = (s: GameState) => (["alliance", "enemy"] as Side[]).map((x) => [line(s, "ford", x, "infantry").tactic, line(s, "ford", x, "missile").tactic]);
  it("keeps tactic tokens through every card of a battle, then spends them", () => {
    const p = allied([{ do: "choose", prompt: "Wait", options: [{ label: "Yes", effects: [] }, { label: "No", effects: [] }] }]);
    const mid = run(p, stronger(p, withTokens), ...endTurn);
    expect([mid.prompt?.kind, tokens(mid)]).toEqual(["choose", [[1, 1], [1, 1]]]);
    expect(tokens(reduce(p, mid, mid.prompt!.heroes[0], { type: "choose", option: 0 }))).toEqual([[0, 1], [0, 1]]);
  });
  it("removes tactic tokens only from the lines that fought", () => {
    const p = allied([]);
    expect(tokens(run(p, stronger(p, withTokens), ...endTurn))).toEqual([[0, 1], [0, 1]]);
  });
  it("lets a card keep one side's tokens for the battle", () => {
    const p = allied([]);
    const s = stronger(p, (g) => { withTokens(g); g.heroes[1].tile = "ford"; g.heroes[1].equipment = [{ uid: "e1", card: "war-banner" }]; });
    expect(tokens(run(p, s, ...endTurn, ["w", { type: "playCard", uid: "e1" }]))).toEqual([[1, 1], [0, 1]]);
  });
  it("asks the group to place tactic tokens during setup if the scenario has them, never on an empty line", () => {
    const p = structuredClone(base);
    p.rules = { ...p.rules, startingTactics: 2 };
    p.scenarios[0].tiles[0].battle!.alliance.mounted = {};
    let s = createGame(p, "three-crossings", party, [1, 2, 3, 4]);
    s = reduce(p, s, "f", { type: "choose", option: 0 });
    expect(s.prompt).toMatchObject({ options: [{ label: "Infantry" }, { label: "Missile" }] });
    s = run(p, s, ["f", { type: "choose", option: 0 }], ["f", { type: "choose", option: 0 }], ["f", { type: "choose", option: 0 }]);
    expect(line(s, "west-bank", "alliance", "infantry").tactic).toBe(2);
    expect(s.prompt).toBeNull();
  });
  it("limits barricades to one per unit, and they block shaking", () => {
    const token = allied([{ do: "token", token: "barricade", side: "enemy", line: "infantry", amount: 9, where: "here" }, { do: "shakeUnits", side: "enemy", line: "infantry", amount: 2, where: "here" }]);
    expect(line(run(token, stronger(token), ...endTurn), "ford", "enemy", "infantry")).toMatchObject({ ready: 3, shaken: 0, barricade: 3 });
  });
});

describe("the enemy player", () => {
  const event = (now: Effect[]) => { const p = structuredClone(base); p.events.push({ id: "test", name: "Test", text: "", now, battle: "none" }); return p; };
  const drawn = (now: Effect[], edit?: (s: GameState) => void): [Pack, GameState] => {
    const p = event(now);
    return [p, reduce(p, start(p, (g) => { g.secret.events = ["test"]; edit?.(g); }), "f", { type: "drawEvent" })];
  };
  const fire = (side: Side): Effect => ({ do: "token", token: "fire", side, line: "infantry", amount: 1, where: "active" });

  it("chooses which half of an allied line burns, removing the units there", () => {
    const [p, s] = drawn([fire("alliance")]);
    // 5 units spread over two halves: 3 and 2.
    expect(s.prompt).toMatchObject({ heroes: ["enemy"], options: [{ label: "The left half: 3 units there" }, { label: "The right half: 2 units there" }] });
    expect(() => reduce(p, s, "f", { type: "choose", option: 0 })).toThrow(/nothing to answer/);
    const l = line(reduce(p, s, "enemy", { type: "choose", option: 0 }), "ford", "alliance", "infantry");
    expect(l).toMatchObject({ ready: 2, fire: 1, barricade: 0 }); // the barricade stood on the left
    expect(l.slots).toEqual(["f", "f", "f", "r", "r", ""]);
  });
  it("decides only what favors the enemy on event cards", () => {
    const who = (e: Effect) => (drawn([e])[1].prompt as { heroes: string[] }).heroes[0];
    const on = (side: Side, token: "tactic" | "barricade", amount: number): Effect => ({ do: "token", token, side, line: "choose", amount, where: "active" });
    expect(who(on("enemy", "barricade", 1))).toBe("enemy");
    expect(who(on("alliance", "barricade", 1))).toBe("f");
    expect(who(fire("enemy"))).toBe("enemy");
    expect(who({ do: "shakeUnits", side: "alliance", line: "choose", amount: 1, where: "active" })).toBe("enemy");
    expect(who({ do: "addUnits", side: "alliance", line: "choose", amount: 1, where: "choose" })).toBe("f");
  });
  it("makes the choices on enemy commander cards, but not on allied ones", () => {
    const ask: Effect[] = [{ do: "hit", side: "alliance", line: "choose", amount: 1, where: "here" }];
    const p = rigged("miss", (x) => { x.rules!.skirmishDie = [{ line: "infantry", commander: true }]; for (const c of x.commanders) c.effects = c.id === "gate-breaker" || c.id === "marshal-tove" ? ask : []; });
    let s = run(p, acting(p), ...endTurn);
    expect(s.prompt).toMatchObject({ heroes: ["enemy"] });
    s = reduce(p, s, "enemy", { type: "choose", option: 0 });
    expect(s.prompt).toMatchObject({ heroes: ["f"] });
    expect(() => reduce(p, s, "enemy", { type: "choose", option: 0 })).toThrow(/nothing to decide/);
  });
  it("lets a pack say who makes a choice", () => {
    const by = (who: "enemy" | "heroes") => (drawn([{ do: "choose", by: who, prompt: "?", options: [{ label: "a", effects: [] }] }])[1].prompt as { heroes: string[] }).heroes[0];
    expect([by("enemy"), by("heroes")]).toEqual(["enemy", "f"]);
  });
  it("can't add units to burning spaces, and putting the fire out frees them", () => {
    let [p, s] = drawn([fire("alliance"), { do: "addUnits", side: "alliance", line: "infantry", amount: 6, where: "active" }]);
    s = reduce(p, s, "enemy", { type: "choose", option: 1 });
    expect(units(line(s, "ford", "alliance", "infantry"))).toBe(3);
    s.heroes[0].tile = "ford";
    s = reduce(p, s, "f", { type: "putOutFire", side: "alliance", line: "infantry" });
    expect(line(s, "ford", "alliance", "infantry")).toMatchObject({ fire: 0, slots: ["R", "r", "r", "", "", ""] });
  });
});

describe("champions, war engines and event chains", () => {
  const draw = (edit: (p: Pack) => void, deck: string[], setup?: (s: GameState) => void): [Pack, GameState] => {
    const p = structuredClone(base); edit(p);
    return [p, reduce(p, start(p, (g) => { g.secret.events = deck; setup?.(g); }), "f", { type: "drawEvent" })];
  };
  it("keeps drawing after a card that says to, and stops at one with a battle", () => {
    const [, s] = draw(() => {}, ["lull", "engines-stir", "engines-stir"], (g) => { tileOf(g, "mill").champions = ["grave-stalker"]; });
    expect(s.turn).toMatchObject({ phase: "action", event: "lull", actions: 4 });
    // A champion is there both times: the enemy Infantry line on every flank gains 2 tactic tokens.
    expect(["west-bank", "ford", "east-ridge"].map((t) => line(s, t, "enemy", "infantry").tactic)).toEqual([2, 2, 2]);
  });
  it("sends a random champion to a war engine nobody crews", () => {
    const [, s] = draw((p) => { p.champions = p.champions.slice(1); p.scenarios[0].tiles.forEach((t) => { delete t.champion; }); }, ["lull", "engines-stir"]);
    expect(tileOf(s, "mill").champions).toEqual(["grave-stalker"]);
    expect(line(s, "ford", "enemy", "infantry").tactic).toBe(0);
  });
  it("updates packs made before infantry had its name", () => {
    const old = JSON.parse(JSON.stringify(base).replaceAll('"infantry"', '"foot"').replaceAll("Infantry line", "foot line")) as Pack;
    old.events[0].now = [{ do: "activeFlank", tile: "west-bank" } as unknown as Effect];
    expect(validatePack(old).length).toBeGreaterThan(0);
    const now = upgrade(old);
    expect(validatePack(now)).toEqual([]);
    expect(now.events[0].now).toEqual([{ do: "activeFlank", where: { tile: "west-bank" } }]);
    expect(now.unitCards).toEqual(base.unitCards);
    expect(upgrade(base)).toEqual(base);
  });
  it("allows several champions on a tile, each costing stress and fought separately", () => {
    const p = rigged("double");
    const s = acting(p, (g) => { g.heroes[0].tile = "mill"; tileOf(g, "mill").champions = ["grave-stalker", "cinder-knight"]; });
    expect(reachable(p, s, "mill").get("tomb")).toBe(2);
    const t = run(p, s, ["f", { type: "conflict", champion: "cinder-knight", actions: 0, cards: [] }], ["f", { type: "pass" }]);
    expect(tileOf(t, "mill").champions).toEqual(["grave-stalker"]);
    expect(t.defeated).toBe(1);
  });
  it("charges 1 stress for each champion passed, and drops champion settings that no longer exist", () => {
    const s = acting(base, (g) => { tileOf(g, "crossroads").champions = ["grave-stalker", "grave-stalker"]; });
    expect(reachable(base, s, "camp").get("ford")).toBe(2);
    const old = structuredClone(base); Object.assign(old.champions[0], { tier: "legendary", stop: true, text: "x", onDefeat: [] });
    expect(upgrade(old)).toEqual(base);
  });
});

describe("tiers, starting tiles and goals", () => {
  it("adds each tier's cards and powers to a class", () => {
    const p = structuredClone(base), c = p.classes[0];
    c.veteran!.powers = [{ ...c.powers[0], id: "vet-power" }];
    const at = (tier: "recruit" | "veteran" | "legendary") => { p.scenarios[0].tier = tier; const s = createGame(p, "three-crossings", party.map((h) => ({ ...h, classId: c.id })), [1, 2, 3, 4]); return s.heroes[0].hand.length; };
    expect([at("recruit"), at("veteran"), at("legendary")]).toEqual([4, 6, 8]);
    p.rules = { startingTactics: 0 }; p.scenarios[0].tier = "veteran";
    let s = createGame(p, "three-crossings", party.map((h) => ({ ...h, classId: c.id })), [1, 2, 3, 4]);
    s.turn.phase = "action"; s.turn.actions = 4;
    s = reduce(p, s, "f", { type: "usePower", power: "vet-power", uid: uid(s, "f", "constitution") });
    expect(s.heroes[0].discard.map((c) => c.card)).toEqual(["constitution"]);
  });
  it("lets each player pick from several starting tiles, including late arrivals", () => {
    const p = structuredClone(base); p.rules = { startingTactics: 0 }; p.scenarios[0].start = ["camp", "woods"];
    expect(validatePack(p)).toEqual([]);
    let s = createGame(p, "three-crossings", party, [1, 2, 3, 4]);
    for (const [id, option] of [["f", 1], ["w", 0], ["c", 1]] as [string, number][]) { expect(s.prompt?.heroes).toEqual([id]); s = reduce(p, s, id, { type: "choose", option }); }
    expect(s.heroes.map((h) => h.tile)).toEqual(["woods", "camp", "woods"]);
    s = addHero(p, s, { id: "x", name: "Xan", classId: "bard" });
    expect(s.prompt).toMatchObject({ heroes: ["x"], options: [{ tile: "camp" }, { tile: "woods" }] });
  });
  it("checks goals about champions, rounds and where heroes stand", () => {
    const s = acting(base, (g) => { g.defeated = 2; g.round = 3; g.heroes[0].tile = "ford"; });
    expect([test({ defeated: 2 }), test({ defeated: 3 }), test({ round: 3 }), test({ heroAt: "ford", gte: 1 }), test({ heroAt: "ford", gte: 2 })]).toEqual([true, false, true, true, false]);
    function test(c: Parameters<typeof condition>[2]) { return condition(base, s, c); }
  });
  it("rejects a deck that would draw forever", () => {
    const p = structuredClone(base); p.scenarios[0].events = [{ event: "engines-stir", count: 1 }];
    expect(validatePack(p)[0]).toMatch(/drawing would never end/);
  });
});

describe("going back", () => {
  it("returns from respite to the action phase with actions intact", () => {
    const s = reduce(base, acting(base), "f", { type: "endActions" });
    expect(s).toMatchObject({ back: "f", turn: { phase: "respite" } });
    const t = reduce(base, s, "f", { type: "back" });
    expect(t.turn).toMatchObject({ phase: "action", actions: 4 });
    expect(t.back).toBeUndefined();
    expect(() => reduce(base, t, "f", { type: "back" })).toThrow(/nothing to go back to/);
  });
  it("steps back through nested menus and returns the card", () => {
    const s = acting(base, (g) => { g.heroes[0].hand = [{ uid: "h", card: "strength" }]; g.heroes[0].equipment = [{ uid: "e", card: "signal-horn" }]; g.tiles.forEach((t) => { if (t.lines) for (const l of LINES) Object.assign(t.lines.alliance[l], { ready: 1, shaken: 2 }); }); });
    let t = run(base, s, ["f", { type: "playCard", uid: "e" }], ["f", { type: "choose", option: 0 }]);
    expect(t.prompt).toMatchObject({ text: expect.stringMatching(/line/) });
    t = reduce(base, t, "f", { type: "back" });
    expect(t.prompt).toMatchObject({ text: "Refresh 2 Alliance units: Which flank?" });
    expect(() => reduce(base, t, "w", { type: "back" })).toThrow();
    t = reduce(base, t, "f", { type: "back" });
    expect(t.prompt).toBeNull();
    expect(t.heroes[0].equipment).toHaveLength(1);
    expect(t.turn.actions).toBe(4);
  });
  it("never undoes a roll or a drawn card, and never leaks the saved state", () => {
    const p = rigged("hit");
    const s = acting(p, (g) => { g.heroes[0].tile = "shrine"; });
    expect(reduce(p, s, "f", { type: "conflict", actions: 0, cards: [] }).back).toBeUndefined(); // dice are on the table
    const d = acting(base, (g) => { Object.assign(g.heroes[0], { classId: "sorcerer", hand: [{ uid: "k", card: "constitution" }] }); });
    expect(reduce(base, d, "f", { type: "usePower", power: "tides-of-chaos", uid: "k" }).back).toBeUndefined();
    expect(publicView(reduce(base, acting(base), "f", { type: "endActions" }))).not.toHaveProperty("secret");
  });
});

describe("respite and absorbing", () => {
  it("allows one rest, and one more for each action left", () => {
    const rest = (actions: number, stress: number, cards = 0) => run(base, acting(base, (g) => { g.turn.actions = actions; g.heroes[0].stress = 4; g.heroes[0].discard = g.heroes[0].hand.splice(0, 3); g.turn.event = "lull"; }), ["f", { type: "endActions" }]).heroes.length && ((s) => reduce(base, s, "f", { type: "respite", stress, cards: s.heroes[0].discard.slice(0, cards).map((c) => c.uid) }))(run(base, acting(base, (g) => { g.turn.actions = actions; g.heroes[0].stress = 4; g.heroes[0].discard = g.heroes[0].hand.splice(0, 3); g.turn.event = "lull"; }), ["f", { type: "endActions" }])).heroes[0];
    expect([rest(0, 2), rest(1, 4), rest(1, 2, 2), rest(2, 4, 2)]).toMatchObject([{ stress: 2 }, { stress: 0 }, { stress: 2, discard: [{}] }, { stress: 0, discard: [{}] }]);
    expect(() => rest(0, 3)).toThrow(/rest once/);
    expect(() => rest(0, 1, 1)).toThrow(/rest once/); // each rest is one or the other
  });
  it("allows no rest beside enemy units, on any flank", () => {
    const s = acting(base, (g) => { g.heroes[0].tile = "east-ridge"; g.activeFlank = "west-bank"; });
    expect(reduce(base, s, "f", { type: "endActions" }).turn.phase).not.toBe("respite");
  });
  it("only lets heroes absorb hits on the active flank, and only if the rules allow it", () => {
    const hit = (tile: string, allow = true) => {
      const p = structuredClone(base);
      p.events.push({ id: "test", name: "Test", text: "", now: [{ do: "hit", side: "alliance", line: "infantry", amount: 1, where: { tile } }], battle: "none" });
      return reduce(p, start(p, (g) => { g.secret.events = ["test"]; g.heroes[1].tile = tile; g.rules.heroesAbsorb = allow; }), "f", { type: "drawEvent" }).prompt?.kind;
    };
    expect([hit("ford"), hit("west-bank"), hit("ford", false)]).toEqual(["absorb", undefined, undefined]);
  });
  it("Barbarian: Dauntless adds half the hero's stress", () => {
    const p = rigged("miss");
    const s = acting(p, (g) => { Object.assign(g.heroes[0], { classId: "barbarian", tile: "shrine", stress: 3, hand: [{ uid: "k", card: "constitution" }] }); });
    const t = run(p, s, ["f", { type: "conflict", actions: 0, cards: [] }], ["f", { type: "usePower", power: "dauntless", uid: "k" }]);
    expect(tileOf(t, "shrine").champions).toEqual([]); // 2 hits against 3 - 1 for mastery
  });
});

describe("joining a game in progress", () => {
  it("adds a hero with a full hand, up to the limit", () => {
    let s = acting(base);
    s = addHero(base, s, { id: "x", name: "Xan", classId: "fighter" });
    expect(s.heroes[3]).toMatchObject({ name: "Xan", tile: "camp", stress: 0 });
    expect(new Set(s.heroes.flatMap((h) => h.hand.map((c) => c.uid))).size).toBe(16);
    expect(s.turn.index).toBe(0); // the current turn carries on
    s = addHero(base, s, { id: "y", name: "Yve", classId: "fighter" });
    expect(() => addHero(base, s, { id: "z", name: "Zed", classId: "bard" })).toThrow(/at most 5/);
  });
});

describe("what players are shown", () => {
  const beats = (s: GameState) => s.beats!.map((b) => b.beat);
  it("lists a fight as card, dice, then results, in order", () => {
    const p = allied([{ do: "roll", dice: 2, side: "enemy", line: "infantry", where: "here" }], "hit");
    const got = beats(run(p, stronger(p), ...endTurn));
    expect(got.map((b) => b.kind)).toEqual(["battle", "line", "card", "dice", "line"]);
    expect(got[1]).toMatchObject({ text: "Infantry: Alliance 5, Ashen Host 3. Alliance attacks." });
    expect(got[2]).toMatchObject({ deck: "unit", side: "alliance" });
    expect(got[3]).toMatchObject({ faces: ["hit", "hit"] });
  });
  it("numbers events without gaps, so clients know what they missed", () => {
    const s = reduce(base, start(base, (g) => { g.secret.events = ["key-moment"]; }), "f", { type: "drawEvent" });
    expect(beats(s).slice(0, 2)).toMatchObject([{ kind: "card", deck: "event" }, { kind: "keyMoment", value: 1 }]);
    expect(s.beats!.map((b) => b.n)).toEqual(s.beats!.map((_, i) => i + 1));
  });
  it("skips a commander shaken by an earlier one", () => {
    const p = rigged("miss", (x) => { x.rules!.skirmishDie = [{ line: "infantry", commander: true }]; });
    const s = run(p, acting(p, (g) => { g.activeFlank = "east-ridge"; g.heroes[0].tile = "mill"; }), ...endTurn);
    const shown = beats(s).flatMap((b) => (b.kind === "card" && b.deck === "commander" ? [b.title] : []));
    expect(shown).toEqual(["The Bone Piper"]);
  });
});

describe("key moments", () => {
  it("ends the scenario after its last key moment, and allows at most 7", () => {
    const p = structuredClone(base);
    p.scenarios[0].keyMoments = [{ text: "One", effects: [] }, { text: "Last", effects: [] }];
    let s = start(p);
    for (const over of [false, true]) {
      s.secret.events = ["key-moment"]; s.turn.phase = "event";
      s = reduce(p, s, "f", { type: "drawEvent" });
      expect(!!s.over).toBe(over);
    }
    p.scenarios[0].keyMoments = Array.from({ length: 8 }, () => ({ text: "x", effects: [] }));
    expect(validatePack(p)[0]).toMatch(/keyMoments: must have 0 to 7/);
  });
});

describe("scenario content", () => {
  it("fires triggers, key moments and choices", () => {
    const s = acting(base, (g) => { g.flags.evacuated = 2; g.heroes[0].tile = "crossroads"; });
    expect(reduce(base, s, "f", { type: "encounter", target: "objective", id: "escort", cards: [] }).over?.result).toBe("win");
    let k = start(base, (g) => { g.secret.events = ["key-moment"]; g.keyMoment = 1; });
    k = reduce(base, k, "f", { type: "drawEvent" });
    expect(k.prompt).toMatchObject({ kind: "choose" });
    k = reduce(base, k, "f", { type: "choose", option: 0 });
    expect(line(k, "ford", "alliance", "infantry").barricade).toBe(2);
    expect(k.turn.phase).toBe("action");
  });
  it("never sends decks or RNG state to players", () => {
    expect(JSON.stringify(publicView(start(base)))).not.toContain("rng");
  });
  it("accepts the demo and pinpoints mistakes in a broken pack", () => {
    expect(validatePack(base)).toEqual([]);
    const bad = structuredClone(base) as any;
    bad.commanders[0].side = "allies";
    bad.events[0].colour = "red";
    expect(validatePack(bad)).toEqual(expect.arrayContaining([expect.stringMatching(/^commanders\[0\]\.side: must be one of/), expect.stringMatching(/^events\[0\]: unknown field "colour"/)]));
    const lost = structuredClone(base);
    lost.scenarios[0].tiles[0].battle!.commanders = ["nobody"];
    expect(validatePack(lost)[0]).toMatch(/no commander called "nobody"/);
    for (const junk of [null, 3, [], {}, { format: 1, scenarios: "x" }]) expect(validatePack(junk).length).toBeGreaterThan(0);
  });
});

describe("rules from the rulebook", () => {
  const power = (effects: Effect[], x: Partial<PowerDef> = {}): PowerDef => ({ id: "test-power", name: "Test", ability: "str", timing: "action", text: "", effects, ...x });
  const withPower = (w: PowerDef, face: Face = "hit") => rigged(face, (p) => { p.classes.find((c) => c.id === "fighter")!.powers = [w]; });
  const use = (s: GameState): [string, Action] => ["f", { type: "usePower", power: "test-power", uid: uid(s, "f", "strength") }];

  it("ends movement for the turn on a stop tile, but not placing", () => {
    const p = withPower(power([{ do: "place", who: "self", to: "any" }]));
    let s = acting(p, (g) => { tileOf(g, "crossroads").stop = true; });
    s = reduce(p, s, "f", { type: "move", to: "crossroads" });
    expect(() => reduce(p, s, "f", { type: "move", to: "camp" })).toThrow(/reached/);
    expect(run(p, s, use(s)).prompt).toMatchObject({ kind: "choose", text: expect.stringMatching(/^Which tile does/) });
  });
  it("lets heroes enter through the enemy side of a flank, but not leave", () => {
    const p = structuredClone(base); p.scenarios[0].paths.find((e) => e.b === "ford")!.enemySide = true;
    const go = (from: string, to: string) => reachable(p, acting(p), from).has(to);
    expect([go("crossroads", "ford"), go("ford", "crossroads")]).toEqual([true, false]);
  });
  it("ends in a loss when stress has no card to take, even with equipment in hand", () => {
    const p = withPower(power([{ do: "stress", who: "self", amount: 5 }]));
    const s = acting(p, (g) => { g.heroes[0].hand = g.heroes[0].hand.filter((c) => c.card === "strength").slice(0, 1); g.heroes[0].equipment = [{ uid: "e", card: "field-rations" }]; });
    expect(run(p, s, use(s)).over).toMatchObject({ result: "loss" });
  });
  it("puts the event discards under the deck after a key moment", () => {
    const p = rigged("miss");
    let s = start(p, (g) => { g.secret.events = ["lull", "stalker", "key-moment"]; g.secret.eventDiscard = ["fresh-levies"]; });
    s = run(p, placed(p, run(p, s, ["f", { type: "drawEvent" }])), ...endTurn);
    while (s.prompt) s = s.prompt.kind === "units" ? placed(p, s) : reduce(p, s, s.prompt.heroes[0], s.prompt.kind === "choose" ? { type: "choose", option: 0 } : { type: "pass" });
    expect(s.secret.events.slice(-2)).toEqual(["lull", "stalker"]);
    expect(s.secret.events.slice(0, 2).sort()).toEqual(["fresh-levies", "key-moment"]);
  });
  it("shares honor cards: any hero can play or discard them, each once per battle", () => {
    const medal: HonorDef = { id: "test-medal", name: "Medal", kind: "medal", ability: "wis", timing: "free", text: "", effects: [{ do: "gainActions", amount: 1 }] };
    const p = rigged("hit", (x) => { x.honor = [medal]; x.scenarios[0].honor = ["test-medal"]; });
    const s = acting(p, (g) => { g.heroes[0].tile = "crossroads"; g.turn.event = "lull"; }), id = s.honor![0].uid;
    const played = reduce(p, s, "f", { type: "playCard", uid: id });
    expect(played).toMatchObject({ honor: [], honorDiscard: [{ uid: id }], turn: { actions: 5 } });
    expect(reduce(p, s, "f", { type: "encounter", target: "objective", id: "escort", cards: [id] }).turn.actions).toBe(1); // 4, less 1 for the card
    expect(() => run(p, played, ["f", { type: "endActions" }], ["f", { type: "respite", stress: 0, cards: [id] }])).toThrow(/once per battle/);
  });
  it("brings the honor cards the host sets, and help after a loss", () => {
    const p = structuredClone(base); p.honor = [{ id: "m", name: "M", kind: "medal", ability: "str", timing: "afterDice", text: "", effects: [] }];
    let s = createGame(p, "three-crossings", party, [1, 2, 3, 4], { cards: { str: 1, wis: 2 }, lost: true });
    const asked: unknown[] = [];
    while (s.prompt) { asked.push([s.source?.kind === "card" && s.source.title, s.prompt.kind === "choose" && s.prompt.text]); s = reduce(p, s, s.prompt.heroes[0], { type: "choose", option: 0 }); }
    // Every question says what it is for, even right after another card was drawn.
    expect(asked.map((x) => (x as string[])[0])).toEqual(Array(6).fill("Help after your last defeat"));
    expect(asked.map((x) => (x as string[])[1])).toEqual(["Draw equipment card 1 of 2: Which hero?", "Draw equipment card 2 of 2: Which hero?", ...[1, 2].flatMap((n) => [`Place tactic token ${n} of 2: Which flank?`, `Place tactic token ${n} of 2: Which Alliance line at West Bank?`])]);
    expect(s.honor!.map((c) => c.card)).toEqual(["m"]);
    expect(s.heroes.reduce((n, h) => n + h.equipment.length, 0)).toBe(2);
    expect(s.tiles.reduce((n, t) => n + (t.lines ? LINES.reduce((k, l) => k + t.lines!.alliance[l].tactic, 0) : 0), 0)).toBe(2);
  });
  it("adds each tier's mastered abilities", () => {
    const p = structuredClone(base); p.classes[0].veteran!.mastered = ["cha"]; p.scenarios[0].tier = "veteran";
    expect(classAt(p, "veteran", p.classes[0].id).mastered).toEqual([...p.classes[0].mastered, "cha"]);
  });
});

describe("effects from the real cards", () => {
  const card = (side: Side, effects: Effect[]): UnitCardDef => ({ id: `${side}-x`, side, line: "infantry", tier: "recruit", count: 1, text: "", effects });
  const enemyLine = (s: GameState) => { const { ready, shaken } = line(s, "ford", "enemy", "infantry"); return [ready, shaken]; };
  const fight = (effects: Effect[], face: Face, more: UnitCardDef[] = []) => { const p = allied(effects, face); p.unitCards.push(...more); return [p, stronger(p, (g) => { if (more.length) g.secret.units.alliance.infantry = [more[0].id, "alliance-x"]; })] as const; };

  it("counts woe as a hit, ignores it, or spreads it", () => {
    const [p, s] = fight([{ do: "fightRule", rule: "woeHits" }, { do: "roll", dice: 2, side: "enemy", line: "infantry", where: "here" }], "woe");
    const t = run(p, s, ...endTurn);
    expect([enemyLine(t), line(t, "ford", "alliance", "infantry").barricade + line(t, "ford", "alliance", "infantry").ready]).toEqual([[1, 2], 4]); // 2 woe: a barricade and one unit shaken
    const [q, u] = fight([{ do: "fightRule", rule: "noWoe" }, { do: "roll", dice: 2, side: "enemy", line: "infantry", where: "here" }], "woe");
    expect(line(run(q, u, ...endTurn), "ford", "alliance", "infantry")).toMatchObject({ ready: 5, barricade: 1 });
  });
  it("reveals another card, which keeps what the first one set up", () => {
    const [p, s] = fight([{ do: "fightRule", rule: "destroy", side: "enemy" }, { do: "nextCard" }], "miss", [{ ...card("alliance", [{ do: "hit", side: "enemy", line: "infantry", amount: 2, where: "here" }]), id: "alliance-y" }]);
    expect(enemyLine(run(p, s, ...endTurn))).toEqual([1, 0]);
  });
  it("picks the line with the fewest or most units, and asks only on a tie", () => {
    const at = (l: "fewest" | "most") => { const p = allied([{ do: "removeUnits", side: "enemy", line: l, amount: 1, where: "here" }]); return run(p, stronger(p, (g) => { line(g, "ford", "enemy", "missile").ready = 2; line(g, "ford", "enemy", "mounted").ready = 4; }), ...endTurn); };
    expect([units(line(at("fewest"), "ford", "enemy", "missile")), units(line(at("most"), "ford", "enemy", "mounted"))]).toEqual([1, 3]);
    const p = allied([{ do: "removeUnits", side: "enemy", line: "most", amount: 1, where: "here" }]);
    expect(run(p, stronger(p, (g) => { line(g, "ford", "enemy", "missile").ready = 3; line(g, "ford", "enemy", "mounted").ready = 1; }), ...endTurn).prompt).toMatchObject({ options: [{ label: "Infantry" }, { label: "Missile" }] });
  });
  it("adds units until a line matches the one facing it, or skips the battle and draws again", () => {
    const p = structuredClone(base);
    p.events.find((e) => e.id === "lull")!.now = [{ do: "addUnits", side: "enemy", line: "infantry", amount: "shortfall", where: "active" }, { do: "if", when: { not: { changed: true } }, then: [{ do: "drawAgain" }] }];
    const go = (n: number) => placed(p, reduce(p, start(p, (g) => { g.activeFlank = "ford"; g.secret.events = ["stalker", "lull"]; line(g, "ford", "enemy", "infantry").ready = n; }), "f", { type: "drawEvent" }));
    expect([go(3).turn.event, units(line(go(3), "ford", "enemy", "infantry"))]).toEqual(["lull", 5]);
    expect(go(5).turn.event).toBe("stalker");
  });
  it("removes a unit that takes a hit, breaks through barricades, or puts every hit on one unit", () => {
    const after = (x: object) => { const p = allied([{ do: "hit", side: "enemy", line: "infantry", amount: 2, where: "here", ...x }]); return line(run(p, stronger(p, (g) => { line(g, "ford", "enemy", "infantry").barricade = 1; }), ...endTurn), "ford", "enemy", "infantry"); };
    expect(after({})).toMatchObject({ ready: 2, shaken: 1, barricade: 0 });
    expect(after({ destroy: true })).toMatchObject({ ready: 2, shaken: 0 });
    expect(after({ pierce: true })).toMatchObject({ ready: 1, shaken: 2 });
    expect(after({ single: true })).toMatchObject({ ready: 2, shaken: 0, barricade: 1 });
  });
  it("splits an amount between lines in one choice", () => {
    const p = allied([{ do: "shakeUnits", side: "enemy", line: "any", amount: 2, where: "here" }]);
    const s = run(p, stronger(p, (g) => { line(g, "ford", "enemy", "mounted").ready = 0; }), ...endTurn);
    expect(s.prompt).toMatchObject({ options: [{ label: "2 Infantry" }, { label: "2 Missile" }, { label: "1 Infantry, 1 Missile" }] });
    const t = reduce(p, s, "f", { type: "choose", option: 2 });
    expect([line(t, "ford", "enemy", "infantry").shaken, line(t, "ford", "enemy", "missile").shaken]).toEqual([1, 1]);
  });
});

describe("adding cards from another pack", () => {
  const cards = structuredClone(base);
  cards.name = "Cards"; cards.sideNames = { alliance: "Alliance", enemy: "Dragon Army" };
  cards.classes.find((c) => c.id === "fighter")!.legendary = { hand: ["strength"], powers: [{ ...cards.classes[0].powers[0], id: "last-stand", name: "Last Stand" }] };
  cards.unitCards = LINES.flatMap((line) => (["alliance", "enemy"] as Side[]).map((side): UnitCardDef => ({ id: `new-${side}-${line}`, side, line, tier: "recruit", count: 3, text: "Hit.", effects: [] })));
  cards.commanders = [{ ...cards.commanders[0], id: "new-commander" }];
  it("keeps scenarios and your own cards, and swaps the demo's placeholders", () => {
    const mine = structuredClone(base);
    mine.scenarios[0].tier = "legendary";
    mine.unitCards.push({ ...mine.unitCards[0], id: "home-made" });
    const p = addCards(mine, cards, base);
    expect(validatePack(p)).toEqual([]);
    expect(p.scenarios).toEqual(mine.scenarios);
    expect(p.unitCards.map((c) => c.id).sort()).toEqual(["home-made", ...cards.unitCards.map((c) => c.id)].sort());
    const placed = mine.scenarios[0].tiles.flatMap((t) => t.battle?.commanders ?? []);
    expect(p.commanders.map((c) => c.id)).toEqual(expect.arrayContaining(["new-commander", ...placed]));
    expect(classAt(p, "legendary", "fighter").powers.map((w) => w.id)).toContain("last-stand");
    expect([p.sideNames?.enemy, classAt(mine, "legendary", "fighter").powers.length]).toEqual(["Dragon Army", 3]);
  });
});

describe("the built-in cards", () => {
  it("replace the old demo's placeholders once and leave later edits alone", () => {
    const old = structuredClone(base), p = withCards(old);
    expect([validatePack(builtIn()), validatePack(p)]).toEqual([[], []]);
    expect(p.scenarios).toEqual(old.scenarios);
    expect(["recruit", "veteran", "legendary"].map((t) => classAt(p, t as "recruit", "wizard").powers.length)).toEqual([3, 5, 7]);
    p.champions.find((c) => c.id === "hill-giant")!.difficulty = 9;
    expect(withCards(p)).toBe(p);
  });
  it("follow the scenario's own numbers of cards", () => {
    const p = builtIn(), sc = p.scenarios[0], medal = p.honor![0].id;
    sc.tier = "veteran"; sc.honor = [medal, medal]; sc.withoutEquipment = [p.equipment[0].id];
    sc.hands = { fighter: { strength: 2, constitution: -1 } };
    expect(validatePack(p)).toEqual([]);
    const s = createGame(p, sc.id, party, [1, 2, 3, 4]), n = (hand: string[], c: string) => hand.filter((x) => x === c).length;
    const was = classAt(p, "veteran", "fighter").hand, now = s.heroes[0].hand.map((c) => c.card);
    expect([n(now, "strength") - n(was, "strength"), n(now, "constitution") - n(was, "constitution")]).toEqual([2, -1]);
    expect(s.honor?.map((c) => c.card)).toEqual([medal, medal]);
    // The host's numbers replace the scenario's, and the other abilities keep theirs.
    const kinds = (cards: object) => createGame(p, sc.id, party, [1, 2, 3, 4], { cards }).honor!.map((c) => c.card);
    expect([kinds({ str: 1 }), kinds({ str: 3, wis: 1 }), kinds({ str: 0 })]).toEqual([[medal], [medal, medal, medal, "wisdom-medal"], []]);
    expect(validatePack(upgrade({ ...p, scenarios: [{ ...sc, reputation: "marauders", withoutEquipment: [], hands: {} }] }))).toEqual([]);
    expect(s.secret.equipment.length).toBe(p.equipment.length - 1);
    sc.withoutEquipment = ["nothing"]; sc.hands = { nobody: {} };
    expect(validatePack(p).length).toBe(2);
  });
});

describe("placing units", () => {
  const draws = (side: Side, amount: number) => { const p = structuredClone(base); p.events.find((e) => e.id === "lull")!.now = [{ do: "addUnits", side, line: "infantry", amount, where: "active" }]; return p; };
  const go = (p: Pack, side: Side) => reduce(p, start(p, (g) => { g.activeFlank = "ford"; g.secret.events = ["lull"]; Object.assign(line(g, "ford", side, "infantry"), { ready: 2, shaken: 0, barricade: 0, slots: ["r", "", "", "r", "", ""] }); }), "f", { type: "drawEvent" });
  it("asks the units' own side for the spaces and uses exactly those", () => {
    for (const [side, who] of [["alliance", "f"], ["enemy", "enemy"]] as const) {
      const p = draws(side, 2), s = go(p, side);
      expect(s.prompt).toMatchObject({ kind: "units", heroes: [who], ready: 2 });
      expect(line(reduce(p, s, who, { type: "placeUnits", spaces: [4, 5] }), "ford", side, "infantry")).toMatchObject({ ready: 4, slots: ["r", "", "", "r", "r", "r"] });
      for (const spaces of [[0, 1], [1], [1, 1], [1, 9], [1, 2, 4]]) expect(() => reduce(p, s, who, { type: "placeUnits", spaces })).toThrow();
    }
  });
  it("doesn't ask when the units fill the line", () => {
    const s = go(draws("alliance", 9), "alliance");
    expect([s.prompt, line(s, "ford", "alliance", "infantry").ready]).toEqual([null, 6]);
  });
  it("starts units where the scenario puts them", () => {
    const p = structuredClone(base), ford = p.scenarios[0].tiles.find((t) => t.id === "ford")!;
    ford.battle!.alliance.infantry = { ready: 2, shaken: 1, barricade: 1, slots: ["", "", "", "s", "R", "r"] };
    expect(validatePack(p)).toEqual([]);
    const s = start(p), l = line(s, "ford", "alliance", "infantry");
    expect(l.slots).toEqual(["", "", "", "s", "R", "r"]);
    paint(s.rules, l, 0, "fire"); paint(s.rules, l, 5, "ready"); paint(s.rules, l, 3, "barricade");
    expect(l).toMatchObject({ slots: ["f", "f", "f", "S", "R", ""], fire: 1, ready: 1, shaken: 1, barricade: 2 });
  });
});

describe("names and rules", () => {
  it("puts the sides' own names into card texts, and nowhere else", () => {
    const p = builtIn();
    expect(withSideNames(p)).toBe(p);
    p.sideNames = { alliance: "Dragon Army", enemy: "Orcs" };
    p.commanders[0].text = "Shake a Dragon Army unit. Add an Alliance unit. Alliances and the dragon army stay.";
    const q = withSideNames(p);
    expect(q.commanders[0].text).toBe("Shake an Orcs unit. Add a Dragon Army unit. Alliances and the dragon army stay.");
    expect(JSON.stringify(q.unitCards)).not.toMatch(/Alliance/);
    expect([q.scenarios[0].id, q.events.map((e) => e.id), q.events.map((e) => e.name)]).toEqual([p.scenarios[0].id, p.events.map((e) => e.id), p.events.map((e) => e.name)]);
    expect(p.commanders[0].text).toContain("Alliance unit"); // the saved pack is untouched
    expect(validatePack(q)).toEqual([]);
  });
  it("finds rules by title, text and related words", () => {
    const list = entries(builtIn(), start(base).rules), top = (q: string) => search(list, q)[0]?.title;
    expect([top("tactic"), top("respite"), top("vile monster"), top("who attacks")]).toEqual(["Tactic tokens", "Resting", "Champions", "Who attacks"]);
    expect(search(list, "zzz")).toEqual([]);
    expect(list.every((x) => x.title && x.text && !/undefined|NaN/.test(x.text))).toBe(true);
  });
});
