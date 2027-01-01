// Read-only rule questions. Both the server and the browser use these, so highlighted moves match enforced moves.
import { ABILITIES, LINES, TIERS } from "./types";
import type { Ability, CardDef, CardInst, ClassDef, Cond, Face, Hero, Line, LineState, Pack, PublicState, RuleSet, ScenarioDef, Side, Tier, TileDef, TileState, Timing, UnitCardDef } from "./types";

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
  battleDie: ["woe", "miss", "hit", "hit", "hit", "double"],
  skirmishDie: [
    { line: "infantry", commander: false }, { line: "missile", commander: false }, { line: "mounted", commander: false },
    { line: "infantry", commander: true }, { line: "missile", commander: true }, { line: "mounted", commander: true },
  ],
  tacticTokens: "spent",
  startingTactics: 0,
  advanceUnits: 1,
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

/** How many honor cards of each ability a scenario starts with. */
export const honorCounts = (p: Pack, sc: ScenarioDef): Record<Ability, number> =>
  Object.fromEntries(ABILITIES.map((a) => [a, (sc.honor ?? []).filter((id) => p.honor?.find((c) => c.id === id)?.ability === a).length])) as Record<Ability, number>;
/** The honor cards for a battle: the scenario's own, cut down or topped up with medals to reach the numbers the host set. */
export function honorFor(p: Pack, sc: ScenarioDef, counts: Partial<Record<Ability, number>> = {}): string[] {
  return ABILITIES.flatMap((a) => {
    const defs = (p.honor ?? []).filter((c) => c.ability === a), own = (sc.honor ?? []).filter((id) => defs.some((c) => c.id === id)), n = counts[a] ?? own.length;
    const spare = defs.find((c) => c.kind === "medal") ?? defs[0];
    return [...own.slice(0, n), ...(spare ? Array<string>(Math.max(0, n - own.length)).fill(spare.id) : [])];
  });
}

/** The ability cards a class starts with in a scenario: those of its tier, plus or minus what the scenario changes. */
export function startingHand(p: Pack, sc: ScenarioDef, classId: string): string[] {
  const hand = [...classAt(p, sc.tier, classId).hand];
  for (const [card, n] of Object.entries(sc.hands?.[classId] ?? {})) {
    for (let i = 0; i < n; i++) hand.push(card);
    for (let i = 0; i > n; i--) { const at = hand.lastIndexOf(card); if (at >= 0) hand.splice(at, 1); }
  }
  return hand;
}

export const scenarioOf = (p: Pack, s: PublicState): ScenarioDef => byId(p.scenarios, s.scenario);
export const tileDef = (p: Pack, s: PublicState, id: string): TileDef => byId(scenarioOf(p, s).tiles, id);
export const tileOf = (s: PublicState, id: string): TileState => byId(s.tiles, id);
export const currentHero = (s: PublicState): Hero => s.heroes[s.turn.index];
export const units = (l: LineState): number => l.ready + l.shaken;
export const strength = (l: LineState): number => (units(l) ? units(l) + l.tactic : 0);
export const capacity = (r: RuleSet, l: LineState): number => Math.max(0, r.lineCapacity - l.fire * r.fireSpaces);
export const cardDef = (p: Pack, id: string): CardDef & { ability?: Ability } =>
  p.abilityCards.find((c) => c.id === id) ?? p.honor?.find((c) => c.id === id) ?? byId(p.equipment, id);
/** The cards a hero can use as ability cards: their own hand and the honor cards the team shares. */
export const handOf = (s: PublicState, h: Hero): CardInst[] => [...h.hand, ...(s.honor ?? [])];

/** Ready and shaken units, plus tactic tokens. */
export function battleStrength(s: PublicState, t: TileState, side: Side, line: Line): number {
  const l = t.lines![side][line];
  const ignore = s.battle?.ignoreShaken?.some((x) => x.tile === t.id && x.side === side && x.line === line);
  const less = (s.battle?.discount ?? []).filter((x) => x.tile === t.id && x.side === side && x.line === line).reduce((n, x) => n + x.n, 0);
  return Math.max(0, strength(ignore ? { ...l, shaken: 0 } : l) - (ignore ? 0 : less));
}
/** The bigger line attacks. The enemy wins ties, unless a power says otherwise. */
export function attackerOf(s: PublicState, t: TileState, line: Line): Side | null {
  const a = battleStrength(s, t, "alliance", line), e = battleStrength(s, t, "enemy", line);
  if (s.battle?.attack && units(t.lines!.alliance[line])) return "alliance";
  return a === 0 && e === 0 ? null : a > e || (a === e && s.battle?.ties) ? "alliance" : "enemy";
}

/** Difficulty or cost after mastery and matching discards, never below 1. */
export function reduced(p: Pack, s: PublicState, h: Hero, ability: Ability, base: number, discards = 0): number {
  const mastery = classOf(p, s, h.classId).mastered.includes(ability) ? 1 : 0;
  return Math.max(1, base - mastery - discards);
}

/**
 * Tiles reachable with one action, mapped to the stress it costs. A move is one step along any path,
 * or any distance along connected roads. Stop tiles end all movement for the turn. Leaving a champion's tile costs stress.
 */
export function reachable(p: Pack, s: PublicState, from: string): Map<string, number> {
  if (s.turn.stopped) return new Map();
  const paths = scenarioOf(p, s).paths;
  const steps = (id: string) => paths.flatMap((e) => e.a === id ? [{ to: e.b, road: !!e.road }] : e.b === id ? [{ to: e.a, road: !!e.road }] : []).filter((e) => !blocked(p, s, id, e.to));
  const leave = (id: string) => leaveStress(p, s, id);
  const best = new Map<string, number>([[from, 0]]);
  const queue = [from];
  while (queue.length) {
    const at = queue.shift()!;
    if (at !== from && stops(p, s, at)) continue;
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
  s.turn.silent || s.turn.noLeaveStress ? 0 : tileOf(s, tile).champions.length * s.rules.championLeaveStress;

/** Tiles one step away along any path. */
export const adjacent = (p: Pack, s: PublicState, from: string): string[] =>
  scenarioOf(p, s).paths.flatMap((e) => (e.a === from ? [e.b] : e.b === from ? [e.a] : []));
/** Heroes can't leave through the enemy half of a battle tile. */
export const blocked = (p: Pack, s: PublicState, from: string, to: string): boolean => {
  const e = scenarioOf(p, s).paths.find((x) => (x.a === from && x.b === to) || (x.b === from && x.a === to));
  return !!e?.enemySide && tileDef(p, s, from).kind === "battle" && tileDef(p, s, to).kind === "adventure";
};
/** Whether entering a tile ends a hero's movement. */
export const stops = (p: Pack, s: PublicState, tile: string): boolean =>
  !s.turn.silent && tileOf(s, tile).stop;
/** Tiles within some number of steps, along any path. */
export function within(p: Pack, s: PublicState, from: string, n: number): string[] {
  const seen = new Set([from]);
  for (let i = 0, edge = [from]; i < n; i++) { edge = edge.flatMap((t) => adjacent(p, s, t)).filter((t) => !seen.has(t)); edge.forEach((t) => seen.add(t)); }
  seen.delete(from);
  return [...seen];
}
/** Battle tiles next to a tile: the flanks beside a battle tile, or those an adventure tile connects to. */
export const flanksBeside = (p: Pack, s: PublicState, tile: string): string[] =>
  tileDef(p, s, tile).battle?.neighbors ?? adjacent(p, s, tile).filter((t) => tileDef(p, s, t).kind === "battle");
/** The tile that holds a flank token now. Tokens move on when a tile falls. */
export const flankAt = (s: PublicState, token: string): string | null => s.tiles.find((t) => t.tokens?.includes(token))?.id ?? null;
export const tokenOf = (t: TileDef): string => t.flank ?? t.id;

/** How many times a hero may rest: once, plus once per action left. Each rest removes stress or returns cards. */
export const rests = (s: PublicState): number => 1 + s.turn.actions;
export const restsUsed = (s: PublicState, stress: number, cards: number): number => Math.ceil(stress / Math.max(1, s.rules.respiteAmount)) + Math.ceil(cards / Math.max(1, s.rules.respiteAmount));

export function canRespite(s: PublicState, h: Hero): boolean {
  const t = tileOf(s, h.tile);
  return !t.champions.length && !(t.lines && LINES.some((l) => units(t.lines!.enemy[l])));
}

export function playable(p: Pack, s: PublicState, h: Hero, timing: Timing): { cards: string[]; powers: { power: string; uid: string }[] } {
  const fits = (d: CardDef) => d.timing === timing && (!d.only || (d.only === "champion" ? s.roll?.use.kind === "conflict" && !!s.roll.use.champion : s.battle?.kind === d.only));
  const hand = handOf(s, h);
  const cards = [...hand, ...h.equipment].filter((c) => fits(cardDef(p, c.card))).map((c) => c.uid);
  const powers = classOf(p, s, h.classId).powers
    .filter((w) => fits(w) && !h.usedPowers.includes(w.id))
    .flatMap((w) => hand.filter((c) => cardDef(p, c.card).ability === w.ability).map((c) => ({ power: w.id, uid: c.uid })));
  return { cards, powers };
}

const tierRank = (t?: Tier) => TIERS.indexOf(t ?? "recruit");
/** A class as it is at a tier: its own cards and powers plus those of every tier reached. */
export function classAt(p: Pack, tier: Tier | undefined, id: string): ClassDef {
  const c = byId(p.classes, id), extra = [tierRank(tier) >= 1 && c.veteran, tierRank(tier) >= 2 && c.legendary].filter((x) => !!x);
  return { ...c, mastered: [...new Set([...c.mastered, ...extra.flatMap((x) => x.mastered ?? [])])], hand: [...c.hand, ...extra.flatMap((x) => x.hand)], powers: [...c.powers, ...extra.flatMap((x) => x.powers)] };
}
export const classOf = (p: Pack, s: PublicState, id: string): ClassDef => classAt(p, scenarioOf(p, s).tier, id);
export const startTiles = (sc: ScenarioDef): string[] => (Array.isArray(sc.start) ? sc.start : [sc.start]);
export const championsOf = (t: TileDef): string[] => (Array.isArray(t.champion) ? t.champion : t.champion ? [t.champion] : []);
export const commandersOn = (p: Pack, s: PublicState, tile: string, side: Side) => (tileOf(s, tile).controlled ? [] : tileOf(s, tile).commanders.filter((c) => byId(p.commanders, c.id).side === side));

/** Cards in one side's deck for a line: the scenario's tier and every tier below it. */
export const unitDeck = (p: Pack, sc: ScenarioDef, side: Side, line: Line): UnitCardDef[] =>
  p.unitCards.filter((c) => c.side === side && c.line === line && TIERS.indexOf(c.tier) <= TIERS.indexOf(sc.tier ?? "recruit") && (!c.scenarios || c.scenarios.includes(sc.id)));

/** Whether a condition holds. "On this tile" means `ctx.tile`. */
export function test(p: Pack, s: PublicState, c: Cond, ctx: { tile?: string; hero?: string } = {}): boolean {
  const t = ctx.tile ? tileOf(s, ctx.tile) : null;
  if ("all" in c) return c.all.every((x) => test(p, s, x, ctx));
  if ("any" in c) return c.any.some((x) => test(p, s, x, ctx));
  if ("not" in c) return !test(p, s, c.not, ctx);
  if ("wilderness" in c) return !!t?.wilderness;
  if ("flag" in c) return (s.flags[c.flag] ?? 0) >= c.gte;
  if ("keyMoment" in c) return s.keyMoment >= c.keyMoment;
  if ("defeated" in c) return (s.defeated ?? 0) >= c.defeated;
  if ("round" in c) return s.round >= c.round;
  if ("heroAt" in c) return s.heroes.filter((h) => h.tile === c.heroAt).length >= c.gte;
  if ("heroAtTag" in c) return tagged(p, s, c.heroAtTag).some((id) => !tileOf(s, id).champions.length && s.heroes.some((h) => h.tile === id));
  if ("tag" in c) return tagged(p, s, c.tag).length > 0;
  if ("activeTag" in c) return tagged(p, s, c.activeTag).includes(s.activeFlank);
  if ("champion" in c) return s.tiles.some((x) => x.champions.includes(c.champion));
  if ("commander" in c) return !!t && commandersOn(p, s, t.id, c.commander).some((x) => x.ready === (c.is === "ready"));
  if ("commandersReady" in c) { const all = s.tiles.flatMap((x) => commandersOn(p, s, x.id, c.commandersReady)); return all.length > 0 && all.every((x) => x.ready); }
  if ("shaken" in c) return !!t?.lines && LINES.some((l) => t.lines![c.shaken][l].shaken > 0);
  if ("fire" in c) return !!t?.lines && LINES.some((l) => t.lines![c.fire][l].fire > 0);
  if ("changed" in c) return (s.memo?.changed ?? 0) > 0;
  if ("stress" in c) return (s.heroes.find((h) => h.id === ctx.hero)?.stress ?? 0) >= c.stress;
  if ("attack" in c) return s.battle?.fight?.side === c.attack && (!c.line || s.battle.fight.line === c.line);
  if ("tile" in c) return tileOf(s, c.tile).controlled === c.controlledBy;
  return s.tiles.filter((x) => x.controlled === c.controlled).length >= c.gte;
}
/** Tiles with a tag. A tile's own id counts as one. */
export const tagged = (p: Pack, s: PublicState, tag: string): string[] => scenarioOf(p, s).tiles.filter((t) => t.id === tag || t.tags?.includes(tag)).map((t) => t.id);
