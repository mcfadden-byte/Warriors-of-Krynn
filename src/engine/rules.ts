// Read-only rule questions. Both the server and the browser use these, so highlighted moves match enforced moves.
import { TIERS } from "./types";
import type { Ability, CardDef, ChampionDef, ClassDef, Cond, Face, Hero, Line, LineState, Pack, PublicState, RuleSet, ScenarioDef, Side, Tier, TileDef, TileState, Timing, UnitCardDef } from "./types";

/** Stands for the enemy side wherever a hero id is expected in a question. */
export const ENEMY = "enemy";

/** Names as players read them. */
export const LINE_NAME: Record<Line, string> = { infantry: "Infantry", missile: "Missile", mounted: "Mounted" };
export const FACE_NAME: Record<Face, string> = { miss: "Miss", hit: "1 hit", double: "2 hits", woe: "Woe" };
export const cap = (s: string): string => s.replace(/^./, (c) => c.toUpperCase());
export const tally = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
/** A counter or rule id, such as "villagers-saved", as words. */
export const words = (id: string): string => cap(id.replace(/-/g, " "));

/** The key moment tracker runs from 0 to this in every scenario. */
export const MAX_KEY_MOMENT = 7;

export const DEFAULT_RULES: RuleSet = {
  actionsPerTurn: 4,
  maxStress: 4,
  minHeroes: 3,
  maxHeroes: 5,
  lineCapacity: 6,
  fireSpaces: 3,
  respiteAmount: 2,
  heroesAbsorb: true,
  championLeaveStress: 1,
  battleDie: ["woe", "miss", "miss", "hit", "hit", "double"],
  skirmishDie: [
    { line: "infantry", commander: false }, { line: "missile", commander: false }, { line: "mounted", commander: false },
    { line: "infantry", commander: true }, { line: "missile", commander: true }, { line: "mounted", commander: true },
  ],
  tacticTokens: "spent",
  startingTactics: 0,
  advanceUnits: 2,
};

/** The hero boards allow 4 stress at Recruit, 5 at Veteran and 6 at Legendary. */
export const rulesFor = (p: Pack, sc: ScenarioDef): RuleSet =>
  ({ ...DEFAULT_RULES, maxStress: 4 + TIERS.indexOf(sc.tier ?? "recruit"), ...p.rules, ...sc.rules });

export class RuleError extends Error {}
export function need(ok: unknown, message: string): asserts ok { if (!ok) throw new RuleError(message); }

export function byId<T extends { id: string }>(list: T[], id: string): T {
  const found = list.find((x) => x.id === id);
  if (!found) throw new RuleError(`Unknown id: ${id}`);
  return found;
}

export const scenarioOf = (p: Pack, s: PublicState): ScenarioDef => byId(p.scenarios, s.scenario);
export const tileDef = (p: Pack, s: PublicState, id: string): TileDef => byId(scenarioOf(p, s).tiles, id);
export const tileOf = (s: PublicState, id: string): TileState => byId(s.tiles, id);
export const currentHero = (s: PublicState): Hero => s.heroes[s.turn.index];
export const units = (l: LineState): number => l.ready + l.shaken;
export const strength = (l: LineState): number => (units(l) ? units(l) + l.tactic : 0);
export const capacity = (r: RuleSet, l: LineState): number => Math.max(0, r.lineCapacity - l.fire * r.fireSpaces);
export const cardDef = (p: Pack, id: string): CardDef & { ability?: Ability } =>
  p.abilityCards.find((c) => c.id === id) ?? byId(p.equipment, id);

/** The bigger line attacks; the enemy wins ties. */
export function battleStrength(s: PublicState, t: TileState, side: Side, line: Line): number {
  const l = t.lines![side][line];
  const ignore = s.battle?.ignoreShaken?.some((x) => x.tile === t.id && x.side === side && x.line === line);
  return strength(ignore ? { ...l, shaken: 0 } : l);
}
export function attackerOf(s: PublicState, t: TileState, line: Line): Side | null {
  const a = battleStrength(s, t, "alliance", line), e = battleStrength(s, t, "enemy", line);
  return a === 0 && e === 0 ? null : a > e ? "alliance" : "enemy";
}

/** Difficulty or cost after mastery and matching discards, never below 1. */
export function reduced(p: Pack, h: Hero, ability: Ability, base: number, discards = 0): number {
  const mastery = byId(p.classes, h.classId).mastered.includes(ability) ? 1 : 0;
  return Math.max(1, base - mastery - discards);
}

/**
 * Tiles reachable with one action, mapped to the stress it costs. A move is one step along any path,
 * or any distance along connected roads. Stop tiles end the move. Leaving a champion's tile costs stress.
 */
export function reachable(p: Pack, s: PublicState, from: string): Map<string, number> {
  const paths = scenarioOf(p, s).paths;
  const steps = (id: string) => paths.flatMap((e) => e.a === id ? [{ to: e.b, road: !!e.road }] : e.b === id ? [{ to: e.a, road: !!e.road }] : []);
  const leave = (id: string) => leaveStress(p, s, id);
  const best = new Map<string, number>([[from, 0]]);
  const queue = [from];
  while (queue.length) {
    const at = queue.shift()!;
    if (at !== from && (tileOf(s, at).stop || tileOf(s, at).champions.some((c) => stopsMovement(byId(p.champions, c)))) && !s.turn.silent) continue;
    for (const e of steps(at)) {
      if (!e.road) continue;
      const cost = best.get(at)! + leave(at);
      if (cost < (best.get(e.to) ?? Infinity)) { best.set(e.to, cost); queue.push(e.to); }
    }
  }
  for (const e of steps(from)) best.set(e.to, Math.min(best.get(e.to) ?? Infinity, leave(from)));
  best.delete(from);
  return best;
}

/** Leaving a tile costs stress for each champion there. */
export const leaveStress = (p: Pack, s: PublicState, tile: string): number =>
  s.turn.silent ? 0 : tileOf(s, tile).champions.reduce((n, c) => n + leaveCost(s.rules, byId(p.champions, c)), 0);

/** Tiles one step away along any path. */
export const adjacent = (p: Pack, s: PublicState, from: string): string[] =>
  scenarioOf(p, s).paths.flatMap((e) => (e.a === from ? [e.b] : e.b === from ? [e.a] : []));

/** How much a respite is worth: double if an action is left to rest a second time. */
export const respiteTotal = (s: PublicState): number => s.rules.respiteAmount * (s.turn.actions > 0 ? 2 : 1);

export function canRespite(s: PublicState, h: Hero): boolean {
  return h.tile !== s.activeFlank && !tileOf(s, h.tile).champions.length;
}

export function playable(p: Pack, s: PublicState, h: Hero, timing: Timing): { cards: string[]; powers: { power: string; uid: string }[] } {
  const cards = [...h.hand, ...h.equipment].filter((c) => cardDef(p, c.card).timing === timing).map((c) => c.uid);
  const powers = classOf(p, s, h.classId).powers
    .filter((w) => w.timing === timing && !h.usedPowers.includes(w.id))
    .flatMap((w) => h.hand.filter((c) => cardDef(p, c.card).ability === w.ability).map((c) => ({ power: w.id, uid: c.uid })));
  return { cards, powers };
}

const tierRank = (t?: Tier) => TIERS.indexOf(t ?? "recruit");
/** A class as it is at a tier: its own cards and powers plus those of every tier reached. */
export function classAt(p: Pack, tier: Tier | undefined, id: string): ClassDef {
  const c = byId(p.classes, id), extra = [tierRank(tier) >= 1 && c.veteran, tierRank(tier) >= 2 && c.legendary].filter((x) => !!x);
  return { ...c, hand: [...c.hand, ...extra.flatMap((x) => x.hand)], powers: [...c.powers, ...extra.flatMap((x) => x.powers)] };
}
export const classOf = (p: Pack, s: PublicState, id: string): ClassDef => classAt(p, scenarioOf(p, s).tier, id);
export const startTiles = (sc: ScenarioDef): string[] => (Array.isArray(sc.start) ? sc.start : [sc.start]);
export const championsOf = (t: TileDef): string[] => (Array.isArray(t.champion) ? t.champion : t.champion ? [t.champion] : []);
export const leaveCost = (r: RuleSet, c: ChampionDef): number => c.leaveStress ?? (tierRank(c.tier) ? 2 : r.championLeaveStress);
export const stopsMovement = (c: ChampionDef): boolean => c.stop ?? tierRank(c.tier) === 2;
/** The champions a random draw can give: any up to the scenario's tier. */
export const championPool = (p: Pack, sc: ScenarioDef): ChampionDef[] => p.champions.filter((c) => tierRank(c.tier) <= tierRank(sc.tier));

/** Cards in one side's deck for a line: the scenario's tier and every tier below it. */
export const unitDeck = (p: Pack, sc: ScenarioDef, side: Side, line: Line): UnitCardDef[] =>
  p.unitCards.filter((c) => c.side === side && c.line === line && TIERS.indexOf(c.tier) <= TIERS.indexOf(sc.tier ?? "recruit") && (!c.scenarios || c.scenarios.includes(sc.id)));

export function test(s: PublicState, c: Cond, tile?: string): boolean {
  if ("all" in c) return c.all.every((x) => test(s, x, tile));
  if ("any" in c) return c.any.some((x) => test(s, x, tile));
  if ("not" in c) return !test(s, c.not, tile);
  if ("wilderness" in c) return !!tile && tileOf(s, tile).wilderness;
  if ("flag" in c) return (s.flags[c.flag] ?? 0) >= c.gte;
  if ("keyMoment" in c) return s.keyMoment >= c.keyMoment;
  if ("defeated" in c) return (s.defeated ?? 0) >= c.defeated;
  if ("round" in c) return s.round >= c.round;
  if ("heroAt" in c) return s.heroes.filter((h) => h.tile === c.heroAt).length >= c.gte;
  if ("tile" in c) return tileOf(s, c.tile).controlled === c.controlledBy;
  return s.tiles.filter((t) => t.controlled === c.controlled).length >= c.gte;
}

