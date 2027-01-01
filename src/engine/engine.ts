// The rules engine: reduce(pack, state, action) => new state. No network, no DOM, no hidden globals.
// Work waits on `state.stack`. run() pops tasks until the stack is empty or a player must answer a prompt.
import { LINES, SIDES } from "./types";
import type { Ability, Source, Prompt, Action, Amount, Beat, ChampionSpot, Face, Option, CardInst, Ctx, Effect, GameState, Hero, HitTarget, Line, LineRef, LineState, Pack, PublicState, Result, RuleSet, ScenarioDef, Side, Task, TileState, UnitSetup, Where, Who } from "./types";
import { pick, shuffle, type Rng } from "./rng";
import * as lines from "./lines";
import { ENEMY, FACE_NAME, LINE_NAME, MAX_KEY_MOMENT, adjacent, attackerOf, battleStrength, blocked, byId, canRespite, cap, capacity, cardDef, championsOf, classOf, commandersOn, currentHero, flankAt, flanksBeside, handOf, honorFor, leaveStress, need, playable, reachable, reduced, rests, restsUsed, rulesFor, scenarioOf, startTiles, startingHand, stops, tagged, tally, test, tileDef, tileOf, tokenOf, unitDeck, units, within } from "./rules";

export interface HeroSetup { id: string; name: string; classId: string }

/** What the host sets before a battle: honor cards per ability, if not the scenario's own, and extra help after a loss. */
export interface Campaign { cards?: Partial<Record<Ability, number>>; lost?: boolean }
const LOSS_BONUS = 2; // equipment cards and tactic tokens after a loss

export function createGame(pack: Pack, scenarioId: string, heroes: HeroSetup[], seed: Rng, campaign: Campaign = {}): GameState {
  const sc = byId(pack.scenarios, scenarioId);
  const rules = rulesFor(pack, sc);
  need(heroes.length >= rules.minHeroes && heroes.length <= rules.maxHeroes, `This scenario needs ${rules.minHeroes} to ${rules.maxHeroes} heroes.`);
  const rng: Rng = [...seed];
  for (let i = 0; i < 4; i++) pick(rng, [0]);
  let nextUid = 1;
  const deck = (side: Side, l: Line) => shuffle(rng, unitDeck(pack, sc, side, l).flatMap((c) => Array<string>(c.count).fill(c.id)));
  const decks = (side: Side) => ({ infantry: deck(side, "infantry"), missile: deck(side, "missile"), mounted: deck(side, "mounted") });
  const none = () => ({ infantry: [], missile: [], mounted: [] });

  const starts = startTiles(sc), choose = starts.length > 1 ? heroes : [];
  const honor = honorFor(pack, sc, campaign.cards);
  const help = campaign.lost ? LOSS_BONUS : 0, tactics = rules.startingTactics + help;
  const note: Source = help ? { kind: "card", deck: "setup", title: "Help after your last defeat", text: `Your team starts with ${help} equipment cards and ${tally(tactics, "tactic token")}. Choose who gets each card, then where each token goes.` }
    : { kind: "card", deck: "setup", title: "Starting tactic tokens", text: `Your side places ${tally(tactics, "tactic token")} before the battle. Each one adds 1 strength to a line in its next fight.` };
  const first = (step: string): Ctx => ({ hero: heroes[0].id, source: note, step });

  const state: GameState = {
    scenario: sc.id, rules,
    heroes: heroes.map((h) => ({
      ...h, tile: starts[0], stress: 0, discard: [], equipment: [],
      hand: startingHand(pack, sc, h.classId).map((card) => ({ uid: `c${nextUid++}`, card })),
    })),
    tiles: initialTiles(sc, rules),
    activeFlank: sc.activeFlank, keyMoment: 0, flags: {}, fired: [], round: 1,
    honor: honor.map((card) => ({ uid: `c${nextUid++}`, card })), honorDiscard: [],
    turn: { index: 0, phase: "event", actions: 0, event: null },
    battle: null, roll: null, prompt: null, log: [sc.name], over: null,
    stack: [
      ...Array.from({ length: tactics }, (_, i): Task => ({ t: "effect", effect: { do: "token", token: "tactic", side: "alliance", line: "choose", amount: 1, where: "choose" }, ctx: first(`Place tactic token ${tactics - i} of ${tactics}`) })),
      ...Array.from({ length: help }, (_, i): Task => ({ t: "effect", effect: { do: "drawEquipment", who: "choose", amount: 1 }, ctx: first(`Draw equipment card ${help - i} of ${help}`) })),
      ...choose.map((h): Task => ({ t: "start", hero: h.id })).reverse(),
    ], // last is first
    secret: {
      rng, nextUid,
      events: shuffle(rng, sc.events.flatMap((e) => Array<string>(e.count).fill(e.event))), eventDiscard: [],
      equipment: shuffle(rng, pack.equipment.map((c) => c.id).filter((id) => !sc.withoutEquipment?.includes(id))),
      units: { alliance: decks("alliance"), enemy: decks("enemy") },
      unitDiscard: { alliance: none(), enemy: none() },
    },
  };
  new Engine(pack, state).run(); // setup choices
  return state;
}

/** The board as a scenario sets it up. The editor draws its preview from this too. */
export function initialTiles(sc: ScenarioDef, rules: RuleSet): TileState[] {
  const line = (u: UnitSetup, l: Line): LineState => lines.settle(rules, { ready: 0, shaken: 0, tactic: 0, barricade: 0, fire: 0, ...u[l] });
  const army = (u: UnitSetup) => ({ infantry: line(u, "infantry"), missile: line(u, "missile"), mounted: line(u, "mounted") });
  return sc.tiles.map((t) => ({
    id: t.id, stop: !!t.stop, wilderness: !!t.wilderness, champions: [...championsOf(t)], warEngine: t.warEngine ?? null, done: [], controlled: null, ...(t.battle ? { tokens: [tokenOf(t)] } : {}),
    lines: t.battle ? { alliance: army(t.battle.alliance), enemy: army(t.battle.enemy) } : null,
    commanders: (t.battle?.commanders ?? []).map((id) => ({ id, ready: true })),
  }));
}

/** Everything a player may see: no RNG state and no deck order. */
export function publicView(s: GameState): PublicState {
  const { secret: _hidden, ...open } = s;
  return open;
}

/** A menu can be left again only if opening it revealed nothing: no dice rolled and no cards drawn. */
function allowBack(before: GameState, s: GameState, by: string) {
  delete s.back;
  delete s.secret.back;
  const known = ({ secret: k }: GameState) => JSON.stringify([k.rng, k.events.length, k.eventDiscard.length, k.equipment.length, k.units]);
  const menu = s.prompt ? s.prompt.heroes.length === 1 && s.prompt.heroes[0] === by : s.turn.phase === "respite" && currentHero(s).id === by;
  if (s.over || !menu || known(before) !== known(s)) return;
  s.back = by;
  const { beats: _shown, ...saved } = structuredClone(before);
  s.secret.back = saved;
  let at: GameState | undefined = s; // menus can nest, but keep the saved chain short
  for (let i = 0; at && i < 8; i++) at = at.secret.back;
  if (at) { delete at.back; delete at.secret.back; }
}

/** Adds a hero to a game in progress. They pick a start tile if there are several, and act last in the round. */
export function addHero(pack: Pack, state: GameState, hero: HeroSetup): GameState {
  const s = structuredClone(state), sc = byId(pack.scenarios, s.scenario);
  need(!s.over, "The scenario is over.");
  need(s.heroes.length < s.rules.maxHeroes, `This scenario allows at most ${s.rules.maxHeroes} heroes.`);
  s.heroes.push({
    ...hero, tile: startTiles(sc)[0], stress: 0, discard: [], equipment: [],
    hand: startingHand(pack, sc, hero.classId).map((card) => ({ uid: `c${s.secret.nextUid++}`, card })),
  });
  delete s.back; // the saved state doesn't know this hero
  delete s.secret.back;
  s.log.push(`${hero.name} joins the battle.`);
  if (startTiles(sc).length > 1) s.stack.unshift({ t: "start", hero: hero.id }); // after anything already under way
  new Engine(pack, s).run();
  return s;
}

/** Applies one action by one hero, or an answer by ENEMY. Throws RuleError and changes nothing if it is illegal. */
export function reduce(pack: Pack, state: GameState, heroId: string, action: Action): GameState {
  const s = structuredClone(state);
  if (action.type === "back") {
    need(s.back === heroId && s.secret.back, "There is nothing to go back to.");
    return { ...s.secret.back, ...(s.beats ? { beats: s.beats } : {}) }; // events keep their numbering
  }
  const e = new Engine(pack, s);
  e.act(heroId, action);
  e.run();
  allowBack(state, s, heroId);
  return s;
}

class Engine {
  constructor(private p: Pack, private s: GameState) {}

  private write(text: string) { this.s.log.push(text); if (this.s.log.length > 200) this.s.log.shift(); }
  private beat(beat: Beat) {
    const b = (this.s.beats ??= []);
    b.push({ n: (b[b.length - 1]?.n ?? 0) + 1, beat });
    if (b.length > 80) b.shift();
  }
  /** Logs a result and shows it under whatever caused it. */
  private log(text: string) { this.write(text); this.beat({ kind: "line", text }); }
  /** Logs something that gets its own card or dice over the board. */
  private show(beat: Beat, text: string) { this.write(text); this.beat(beat); if (beat.kind !== "dice" && beat.kind !== "line") this.s.source = beat; }
  private showDice(text: string, note?: string) {
    const r = this.s.roll!;
    this.show({ kind: "dice", label: r.label, faces: [...r.faces], bonus: r.bonus, ...(r.use.kind === "conflict" ? { needs: r.use.difficulty } : {}), ...(note ? { note } : {}) }, text);
  }
  /** Queues tasks to run next, in the order given. */
  private push(...tasks: Task[]) { this.s.stack.push(...tasks.reverse()); }
  private effects(effects: Effect[], ctx: Ctx): Task[] {
    const from = ctx.source ?? this.s.source, c = from ? { ...ctx, source: from } : ctx; // a response played in between mustn't replace the card being resolved
    return effects.map((effect) => ({ t: "effect", effect, ctx: c }));
  }
  private hero(id: string): Hero { return byId(this.s.heroes, id); }
  private heroesOn(tile: string): Hero[] { return this.s.heroes.filter((h) => h.tile === tile); }
  private side(side: Side) { return this.p.sideNames?.[side] ?? (side === "alliance" ? "Alliance" : "Enemy"); }
  private tileName(id: string) { return tileDef(this.p, this.s, id).name; }
  private lineName(t: HitTarget) { return `${this.side(t.side)} ${LINE_NAME[t.line]}, ${this.tileName(t.tile)}`; }
  private line(t: HitTarget): LineState { return tileOf(this.s, t.tile).lines![t.side][t.line]; }
  private inPlay(id: string) { const t = tileOf(this.s, id); return !!t.lines && !t.controlled; }

  private take(from: CardInst[], uid: string): CardInst {
    const i = from.findIndex((c) => c.uid === uid);
    need(i >= 0, "That card isn't available.");
    return from.splice(i, 1)[0];
  }
  /** Takes an ability card out of the hero's hand, or an honor card from the team, and discards it to the right pile. */
  private discard(h: Hero, uid: string): CardInst {
    const honor = this.s.honor?.some((c) => c.uid === uid), c = this.take(honor ? this.s.honor! : h.hand, uid);
    (honor ? (this.s.honorDiscard ??= []) : h.discard).push(c);
    return c;
  }
  private restore(h: Hero, uid: string) {
    need(!this.s.honorDiscard?.some((c) => c.uid === uid), "Honor cards work once per battle.");
    h.hand.push(this.take(h.discard, uid));
  }
  private discardMatching(h: Hero, uids: string[], ability: string) {
    need(new Set(uids).size === uids.length, "A card was chosen twice.");
    for (const uid of uids) need(cardDef(this.p, this.discard(h, uid).card).ability === ability, `Only ${ability.toUpperCase()} cards can be discarded here.`);
  }

  // ---------- Player input ----------
  act(heroId: string, a: Action) {
    const s = this.s;
    need(!s.over, "The scenario is over.");
    if (!s.prompt) { delete s.source; s.roll = null; } // a new action explains itself, and earlier dice are finished
    if (heroId === ENEMY) {
      const q = s.prompt;
      need((q?.kind === "choose" || q?.kind === "units") && q.heroes.includes(ENEMY), "The enemy has nothing to decide right now.");
      return q.kind === "units" ? this.pickSpaces(q, a) : this.pickOption(q, a);
    }
    const h = this.hero(heroId);
    if (s.prompt) return this.answer(h, a);
    if (s.turn.phase === "event" && (a.type === "playCard" || a.type === "usePower")) return a.type === "playCard" ? this.playCard(h, a.uid, ["turnStart"]) : this.usePower(h, a.power, a.uid, ["turnStart"]);
    need(currentHero(s).id === heroId, "It isn't this hero's turn.");
    const tile = tileOf(s, h.tile);

    if (a.type === "drawEvent") {
      need(s.turn.phase === "event", "The event has already been drawn.");
      return this.drawEvent(h);
    }
    if (a.type === "respite") return this.respite(h, a.stress, a.cards);
    need(s.turn.phase === "action", "That can only be done in the action phase.");

    switch (a.type) {
      case "move": {
        const stress = reachable(this.p, s, h.tile).get(a.to);
        need(stress !== undefined, "That tile can't be reached with one action.");
        this.spend(1);
        return this.walk(h, a.to, stress);
      }
      case "conflict": {
        need(Number.isInteger(a.actions) && a.actions >= 0, "Invalid number of extra actions.");
        const objective = a.objective ? this.objective(h, a.objective, "conflict") : null;
        const foe = a.champion ?? tile.champions[0];
        if (!objective) need(foe && tile.champions.includes(foe), "That champion isn't here.");
        const target = objective ?? byId(this.p.champions, foe);
        this.spend(1 + a.actions);
        this.discardMatching(h, a.cards, target.ability);
        this.push({
          t: "roll", n: 1 + a.actions + a.cards.length, label: `${h.name} vs ${target.name}`, tile: h.tile,
          use: { kind: "conflict", hero: h.id, difficulty: reduced(this.p, s, h, target.ability, target.difficulty), tile: h.tile, ...(objective ? { objective: objective.id } : { champion: target.id }) },
        });
        return;
      }
      case "encounter": return this.encounter(h, tile, a);
      case "playCard": return this.playCard(h, a.uid, ["action", "free"]);
      case "usePower": return this.usePower(h, a.power, a.uid, ["action", "free"]);
      case "putOutFire": {
        need(tile.lines && tile.lines[a.side]?.[a.line]?.fire, "There is no fire there.");
        this.spend(1);
        lines.douse(s.rules, tile.lines[a.side][a.line]);
        this.log(`${h.name} puts out a fire at ${this.tileName(h.tile)}.`);
        return;
      }
      case "transfer": {
        const from = this.hero(a.from), to = this.hero(a.to);
        need(from !== to && (from === h || to === h) && from.tile === to.tile, "Both heroes must be on your tile, and you must be one of them.");
        this.spend(1);
        const c = this.take(from.equipment, a.uid);
        to.equipment.push(c);
        this.log(`${from.name} gives ${cardDef(this.p, c.card).name} to ${to.name}.`);
        return;
      }
      case "endActions": s.turn.phase = "respite"; if (!canRespite(s, h)) this.push({ t: "battle" }); return;
      default: need(false, "There is nothing to answer right now.");
    }
  }

  private walk(h: Hero, to: string, stress: number) {
    h.tile = to;
    if (stops(this.p, this.s, to) && h === currentHero(this.s)) this.s.turn.stopped = true;
    this.log(`${h.name} moves to ${this.tileName(to)}.`);
    this.push(...(stress ? [{ t: "stress", hero: h.id, n: stress } as Task] : []),
      ...(this.inPlay(to) ? [{ t: "window", timing: "heroMoved", tile: to, heroes: this.s.heroes.filter((x) => x !== h && x.tile !== to).map((x) => x.id) } as Task] : []));
  }
  private spend(n: number) {
    need(this.s.turn.actions >= n, "Not enough actions left.");
    this.s.turn.actions -= n;
  }

  private objective(h: Hero, id: string, kind: "conflict" | "examine", at = h.tile) {
    const o = byId(tileDef(this.p, this.s, at).objectives ?? [], id);
    need(o.kind === kind, "That objective is resolved another way.");
    need(o.repeatable || !tileOf(this.s, at).done.includes(id), "That objective is already done.");
    need(!o.requires || test(this.p, this.s, o.requires, { tile: at, hero: h.id }), "That objective isn't available yet.");
    return o;
  }

  /** Encounters succeed automatically once their action cost is paid. */
  private encounter(h: Hero, tile: TileState, a: Extract<Action, { type: "encounter" }>) {
    if (a.tile && a.tile !== h.tile) { need(this.s.turn.remote, "Your hero isn't on that tile."); tile = tileOf(this.s, a.tile); }
    const key = [tile.id, a.target, a.id ?? ""].join("/");
    need(!this.s.turn.encounters?.includes(key), "You can't use the same encounter twice in a turn.");
    need(!tile.champions.length, "A champion is blocking this tile.");
    const ctx: Ctx = { hero: h.id, tile: tile.id };
    const pay = (ability: Parameters<typeof reduced>[3], cost: number) => {
      this.spend(reduced(this.p, this.s, h, ability, cost, a.cards.length));
      this.discardMatching(h, a.cards, ability);
      (this.s.turn.encounters ??= []).push(key);
    };
    if (a.target === "power") {
      const w = tileDef(this.p, this.s, tile.id).power;
      need(w, "This tile has no power.");
      pay(w.ability, w.cost);
      this.show({ kind: "card", deck: "tile", title: w.name, text: w.text, sub: `${h.name} at ${this.tileName(tile.id)}`, ability: w.ability }, `${h.name} uses ${w.name}.`);
      this.push(...this.effects(w.effects, ctx));
    } else if (a.target === "commander") {
      const c = tile.commanders.find((x) => x.id === a.id);
      const def = c && byId(this.p.commanders, c.id);
      need(!tile.controlled, "This flank has fallen, so its commanders have no more effect.");
      need(c && def?.side === "alliance" && def.refresh && !c.ready, "There is no shaken allied commander to refresh.");
      pay(def.refresh.ability, def.refresh.cost);
      c.ready = true;
      this.show({ kind: "card", deck: "commander", title: def.name, text: "Ready to fight again.", ...(def.index ? { index: def.index } : {}), sub: `Rallied by ${h.name}`, side: "alliance" }, `${h.name} rallies ${def.name}.`);
    } else {
      const o = this.objective(h, a.id ?? "", "examine", tile.id);
      pay(o.ability, o.difficulty);
      if (!o.repeatable) tile.done.push(o.id);
      this.show({ kind: "card", deck: "tile", title: o.name, text: o.text, sub: `Completed by ${h.name}`, ability: o.ability }, `${h.name} completes ${o.name}.`);
      this.push(...this.effects(o.effects, ctx));
    }
  }

  /** Starts a new card, so "same line" and "if anything changed" look only at this one. */
  private begin() { this.s.memo = { changed: 0 }; }

  private playCard(h: Hero, uid: string, timings: string[], extra: Partial<Ctx> = {}) {
    const inHand = handOf(this.s, h).some((c) => c.uid === uid), honor = this.s.honor?.some((c) => c.uid === uid);
    const def = cardDef(this.p, (inHand ? handOf(this.s, h) : h.equipment).find((c) => c.uid === uid)?.card ?? "");
    need(timings.includes(def.timing) && playable(this.p, this.s, h, def.timing).cards.includes(uid), `${def.name} can't be played right now.`);
    if (def.timing === "action") this.spend(1);
    if (inHand) this.discard(h, uid); else this.take(h.equipment, uid); // equipment is used up
    this.show({ kind: "card", deck: inHand ? "ability" : "equipment", title: def.name, text: def.text, sub: `${honor ? "Honor card, played" : "Played"} by ${h.name}`, ...(def.ability ? { ability: def.ability } : {}) }, `${h.name} plays ${def.name}.`);
    this.begin();
    this.push(...this.effects(def.effects, { hero: h.id, tile: h.tile, ...extra }));
  }

  private usePower(h: Hero, id: string, uid: string, timings: string[], extra: Partial<Ctx> = {}) {
    const w = byId(classOf(this.p, this.s, h.classId).powers, id);
    need(timings.includes(w.timing) && playable(this.p, this.s, h, w.timing).powers.some((x) => x.power === id && x.uid === uid), `${w.name} can't be used right now.`);
    if (w.timing === "action") this.spend(1);
    this.discardMatching(h, [uid], w.ability);
    this.show({ kind: "card", deck: "power", title: w.name, text: w.text, sub: `Used by ${h.name}`, ability: w.ability }, sentence(`${h.name} uses ${w.name}`));
    this.begin();
    this.push(...this.effects(w.effects, { hero: h.id, tile: h.tile, ...extra }));
  }

  /** Takes one champion off a tile and returns what that causes. */
  private defeat(tile: TileState, id: string, ctx: Ctx): Task[] {
    const def = byId(this.p.champions, id);
    tile.champions.splice(tile.champions.indexOf(id), 1);
    this.s.defeated = (this.s.defeated ?? 0) + 1;
    this.log(`${def.name} is defeated.`);
    return [...(ctx.hero ? [{ t: "window", timing: "championDefeated", tile: tile.id, heroes: [ctx.hero] } as Task] : [])];
  }
  /** A tile named in an effect, where "here" is the acting hero's or war engine's tile. */
  private place(tile: string, ctx: Ctx): string { return tile === "here" ? ctx.tile ?? this.hero(ctx.hero ?? currentHero(this.s).id).tile : tile; }

  private drawEvent(h: Hero) {
    const { secret: k, turn } = this.s;
    if (!k.events.length) { k.events = shuffle(k.rng, k.eventDiscard); k.eventDiscard = []; }
    if (!k.events.length) { turn.event = null; return this.push({ t: "phase", phase: "action" }); } // every card has left the game
    const id = k.events.pop()!;
    k.eventDiscard.push(id);
    const ev = byId(this.p.events, id);
    turn.event = id;
    turn.again = ev.battle === "draw-again";
    turn.remove = !!ev.remove;
    this.show({ kind: "card", deck: "event", title: ev.name, text: ev.text, ...(ev.index ? { index: ev.index } : {}), sub: ev.battle === "draw-again" ? "Then reveal another event" : ev.battle === "none" ? "No battle this turn" : ev.battle === "all-out" ? `All-out battle, ${ev.noCommanders ? "without" : "with"} commanders` : "Skirmish" }, sentence(`Event: ${ev.name}`));
    this.begin();
    this.push(...(ev.keyMoment ? this.effects([{ do: "keyMoment" }], { by: "event", hero: h.id }) : []), ...this.effects(ev.now, { by: "event", hero: h.id }), { t: "afterEvent", hero: h.id });
  }

  private respite(h: Hero, stress: number, cards: string[]) {
    need(this.s.turn.phase === "respite", "Respite comes after your actions.");
    const n = rests(this.s), each = this.s.rules.respiteAmount;
    need(Number.isInteger(stress) && stress >= 0 && restsUsed(this.s, stress, cards.length) <= n, `You can rest ${n === 1 ? "once" : `${n} times`}. Each time, remove ${each} stress or return ${tally(each, "card")}.`);
    const healed = Math.min(h.stress, stress);
    h.stress -= healed;
    for (const uid of cards) this.restore(h, uid);
    if (healed || cards.length) this.log(`${h.name} rests, recovering ${healed} stress and returning ${tally(cards.length, "card")}.`);
    this.push({ t: "battle" });
  }

  private answer(h: Hero, a: Action) {
    const s = this.s, q = s.prompt!;
    need(q.heroes.includes(h.id), "This hero has nothing to answer.");
    const rest = q.heroes.filter((x) => x !== h.id);
    switch (q.kind) {
      case "response": {
        s.prompt = null;
        if (a.type === "pass") { if (rest.length) s.prompt = { ...q, heroes: rest }; return; }
        const extra: Partial<Ctx> = { ...(q.timing === "heroMoved" ? { tile: q.tile } : {}), ...(q.n ? { n: q.n } : {}) };
        this.push({ t: "window", timing: q.timing, tile: q.tile, ...(q.timing === "heroMoved" || q.timing === "championDefeated" || q.timing === "absorbed" ? { heroes: q.heroes } : {}), ...(q.n ? { n: q.n } : {}) }); // reopen after the effect: more responses may matter now
        if (a.type === "playCard") return this.playCard(h, a.uid, [q.timing], extra);
        if (a.type === "usePower") return this.usePower(h, a.power, a.uid, [q.timing], extra);
        break;
      }
      case "absorb": {
        need(a.type === "absorb" && Number.isInteger(a.n) && a.n >= 0 && a.n <= q.n, "Choose how many hits to absorb.");
        const left = q.n - a.n, how = { ...(q.destroy ? { destroy: true } : {}), ...(q.pierce ? { pierce: true } : {}), ...(q.single ? { single: true } : {}) };
        s.prompt = null;
        if (left && rest.length) s.prompt = { ...q, n: left, heroes: rest };
        else if (left) this.push({ t: "hit", target: q.target, n: left, asked: true, ...how });
        if (a.n) {
          this.log(`${h.name} absorbs ${tally(a.n, "hit")}.`);
          // The stress may need its own prompt, so the remaining question waits underneath it.
          if (s.prompt) { this.push({ t: "hit", target: q.target, n: left, ...how }); s.prompt = null; }
          this.push({ t: "stress", hero: h.id, n: a.n }, { t: "window", timing: "absorbed", tile: h.tile, heroes: [h.id], n: a.n });
        }
        return;
      }
      case "overflow": {
        need(a.type === "discard", "Choose a card to lose.");
        this.take(h.hand, a.uid); // lost for the rest of the battle, unlike a used card
        s.prompt = null;
        this.log(`${h.name} loses a card to stress.`);
        if (q.n > 1) this.push({ t: "stress", hero: h.id, n: q.n - 1 });
        return;
      }
      case "dice": {
        need(a.type === "pickDice" && s.roll, "Choose dice.");
        const dice = [...new Set(a.dice)];
        need(dice.length <= q.max && dice.every((i) => Number.isInteger(i) && i >= 0 && i < s.roll!.faces.length), `Choose up to ${q.max} dice.`);
        if (q.ignore) {
          s.roll.faces = s.roll.faces.filter((_, i) => !dice.includes(i));
          s.prompt = null;
          return this.showDice(`${h.name} ignores ${tally(dice.length, "die", "dice")}: ${s.roll.faces.map((f) => FACE_NAME[f]).join(", ") || "None left"}.`, `${h.name} ignores ${dice.length}`);
        }
        for (const i of dice) s.roll.faces[i] = pick(s.secret.rng, s.rules.battleDie);
        s.prompt = null;
        this.showDice(`${h.name} rerolls ${tally(dice.length, "die", "dice")}: ${s.roll.faces.map((f) => FACE_NAME[f]).join(", ")}.`, `${h.name} rerolls ${dice.length}`);
        return;
      }
      case "returnCards": {
        need(a.type === "pickCards" && a.cards.length <= q.max, `Choose up to ${q.max} cards.`);
        for (const uid of a.cards) {
          need(cardDef(this.p, h.discard.find((c) => c.uid === uid)?.card ?? "").ability !== q.not || !q.not, `That card can't be ${q.not?.toUpperCase()}.`);
          h.hand.push(this.take(h.discard, uid));
        }
        s.prompt = null;
        return;
      }
      case "units": return this.pickSpaces(q, a);
      case "choose": return this.pickOption(q, a);
    }
    need(false, "That doesn't answer the current question.");
  }

  /** New units go to a line. Their side decides where they stand, unless they fill it. */
  private arrive(t: Extract<Task, { t: "units" }>) {
    if (!this.inPlay(t.target.tile)) return;
    const l = this.line(t.target), free = lines.freeSpaces(this.s.rules, l), n = Math.min(t.ready + t.shaken, free.length), ready = Math.min(t.ready, n);
    if (!n) return this.log(`${this.lineName(t.target)}: No room for more units.`);
    if (n === free.length) return this.stand(t.target, free.slice(0, n), ready);
    this.s.prompt = { kind: "units", heroes: [t.target.side === "enemy" ? ENEMY : t.hero ?? currentHero(this.s).id], target: t.target, ready, shaken: n - ready };
  }
  private stand(t: HitTarget, at: number[], ready: number) {
    lines.put(this.s.rules, this.line(t), at, ready);
    this.touch(t, at.length);
    this.log(`${this.lineName(t)}: ${at.length} added.`);
  }
  private pickSpaces(q: Extract<Prompt, { kind: "units" }>, a: Action) {
    const n = q.ready + q.shaken;
    need(a.type === "placeUnits" && Array.isArray(a.spaces) && a.spaces.length === n && new Set(a.spaces).size === n, `Choose ${tally(n, "space")}.`);
    const free = lines.freeSpaces(this.s.rules, this.line(q.target));
    need(a.spaces.every((i) => free.includes(i)), "That space isn't empty.");
    this.s.prompt = null;
    this.stand(q.target, a.spaces, q.ready);
  }

  private pickOption(q: Extract<Prompt, { kind: "choose" }>, a: Action) {
    need(a.type === "choose" && q.options[a.option], "Choose one of the options.");
    this.s.prompt = null;
    this.push(...structuredClone(q.options[a.option].tasks));
  }

  // ---------- Task loop ----------
  run() {
    const s = this.s;
    for (let steps = 0; !s.over && !s.prompt; steps++) {
      if (steps > 5000) throw new RuleError5000();
      const task = s.stack.pop();
      if (task) { this.exec(task); continue; }
      const triggers = scenarioOf(this.p, s).triggers ?? [];
      const i = triggers.findIndex((t, n) => !s.fired.includes(n) && test(this.p, s, t.when, { tile: currentHero(s).tile, hero: currentHero(s).id }));
      if (i < 0) break;
      s.fired.push(i);
      delete s.source;
      this.push(...this.effects(triggers[i].effects, { by: "event", hero: currentHero(s).id }));
    }
    if (s.over) { s.stack = []; s.prompt = null; }
  }

  private exec(t: Task) {
    const s = this.s;
    switch (t.t) {
      case "effect": if (t.ctx.source) s.source = t.ctx.source; return this.effect(t.effect, t.ctx);
      case "gain": return this.gain(this.hero(t.hero), t.card);
      case "draw": return this.drawEvent(this.hero(t.hero));
      case "start":
        s.source = { kind: "card", deck: "setup", title: "Starting tiles", text: "Each hero starts the battle on one of these tiles." };
        return this.ask(t.hero, `Where does ${this.hero(t.hero).name} start?`, startTiles(scenarioOf(this.p, s)).map((tile) => ({ label: this.tileName(tile), tile, tasks: [{ t: "effect", effect: { do: "moveHero", who: "self", tile }, ctx: { hero: t.hero } }] })));
      case "engine": {
        const tile = tileOf(s, t.tile), def = tile.warEngine && byId(this.p.warEngines ?? [], tile.warEngine);
        if (!def) return;
        const crewed = tile.champions.length > 0;
        this.show({ kind: "card", deck: "engine", title: def.name, text: def.text, ...(def.index ? { index: def.index } : {}), sub: `${crewed ? "Crewed" : "Not crewed"}, at ${this.tileName(t.tile)}`, side: "enemy" }, `${def.name} (${crewed ? "crewed" : "not crewed"}): ${def.text}`);
        this.begin();
        return this.push(...this.effects(crewed ? def.crewed : def.uncrewed ?? [{ do: "champion", tile: "here", champion: "random" }], { by: "enemy", tile: t.tile }));
      }
      case "units": return this.arrive(t);
      case "burn": {
        const lost = lines.burn(s.rules, this.line(t.target), t.block);
        if (lost) this.gone(t.target.side, lost);
        this.touch(t.target, 1);
        return this.log(`${this.lineName(t.target)}: ${cap(this.blockName(t.block))} on fire${lost ? `, ${lost} removed` : ""}.`);
      }
      case "stress": return this.stress(this.hero(t.hero), t.n);
      case "hit": return this.hit(t);
      case "roll": {
        const n = Math.min(t.n, 30);
        s.roll = { faces: Array.from({ length: n }, () => pick(s.secret.rng, s.rules.battleDie)), bonus: t.use.kind === "attack" ? t.use.effect.bonus ?? 0 : 0, label: t.label, use: t.use, open: true };
        this.showDice(`${t.label}: ${s.roll.faces.map((f) => FACE_NAME[f]).join(", ")}.`);
        return this.push({ t: "window", timing: "afterDice", tile: t.tile }, { t: "rollDone" });
      }
      case "rollDone": return this.rollDone();
      case "window": {
        const here = t.heroes ? t.heroes.map((id) => this.hero(id)) : this.heroesOn(t.tile);
        const heroes = here.filter((h) => { const o = playable(this.p, s, h, t.timing); return o.cards.length || o.powers.length; }).map((h) => h.id);
        if (heroes.length) s.prompt = { kind: "response", timing: t.timing, tile: t.tile, heroes, ...(t.n ? { n: t.n } : {}) };
        return;
      }
      case "afterEvent": {
        const { turn, secret: k } = s;
        const leave = turn.again && turn.remove, id = turn.event;
        if (leave && id) k.eventDiscard.splice(k.eventDiscard.lastIndexOf(id), 1);
        const at = id && !turn.again && byId(this.p.events, id).battleAt;
        if (at) turn.battleTile = this.spots(at, { by: "event" }).ids[0];
        return this.push(turn.again ? { t: "draw", hero: t.hero } : { t: "phase", phase: "action" });
      }
      case "reshuffle":
        s.secret.events.unshift(...shuffle(s.secret.rng, s.secret.eventDiscard)); // the end of the list is the top of the deck
        s.secret.eventDiscard = [];
        return;
      case "battle": return this.battle();
      case "battleOn": return this.battleOn(t.face);
      case "commanders": {
        const tile = this.battleTile();
        return this.push(...commandersOn(this.p, s, tile, t.side).filter((c) => c.ready).map((c): Task => ({ t: "commander", id: c.id, tile })));
      }
      case "commander": {
        // Checked again here, because an earlier commander may have shaken this one.
        const tile = t.tile ?? s.activeFlank, c = tileOf(s, tile).commanders.find((x) => x.id === t.id), def = byId(this.p.commanders, t.id);
        if (!c?.ready || !this.inPlay(tile)) return;
        this.show({ kind: "card", deck: "commander", title: def.name, text: def.text, ...(def.index ? { index: def.index } : {}), sub: `${this.side(def.side)} commander`, side: def.side }, `${def.name}: ${def.text}`);
        this.begin();
        return this.push(...this.effects(def.effects, { ...(def.side === "enemy" ? { by: "enemy" as const } : {}), tile }));
      }
      case "fight": return this.fight(t.line);
      case "spendTactics": {
        // Lines that fought lose the tokens they fought with. Any added since then are for a later battle.
        const b = s.battle, at = b && tileOf(s, this.battleTile()).lines;
        if (at && s.rules.tacticTokens === "spent") for (const x of b.counted ?? []) if (!b.keep.includes(x.side)) at[x.side][x.line].tactic = Math.max(0, at[x.side][x.line].tactic - x.n);
        return;
      }
      case "reveal": return this.reveal(t.card);
      case "resolve": return this.resolve(t.card);
      case "control": return this.control();
      case "advance": return this.advance(t);
      case "phase":
        s.turn.phase = t.phase;
        if (t.phase === "action") s.turn.actions += s.rules.actionsPerTurn;
        return;
      case "endTurn": {
        const index = (s.turn.index + 1) % s.heroes.length;
        if (index === 0) s.round++;
        s.battle = null;
        s.roll = null;
        s.turn = { index, phase: "event", actions: 0, event: null };
        return;
      }
    }
  }

  // ---------- Damage and stress ----------
  private stress(h: Hero, n: number) {
    if (n <= 0) { const was = h.stress; h.stress = Math.max(0, was + n); this.log(`${h.name} recovers ${was - h.stress} stress.`); return; }
    const over = Math.max(0, h.stress + n - this.s.rules.maxStress);
    h.stress += n - over;
    this.log(`${h.name} takes ${n} stress.`);
    if (!over) return;
    if (!h.hand.length) return this.end("loss", `${h.name} is overwhelmed by stress.`);
    this.s.prompt = { kind: "overflow", heroes: [h.id], n: over };
  }

  /** Barricades fall first, then ready units are shaken, then shaken units are removed. */
  private hit(t: Extract<Task, { t: "hit" }>) {
    if (!this.inPlay(t.target.tile)) return;
    const l = this.line(t.target);
    const n = Math.min(t.n, l.barricade + l.ready * 2 + l.shaken);
    if (n <= 0) return;
    const absorbers = t.target.tile === this.battleTile() && this.s.rules.heroesAbsorb !== false ? this.heroesOn(t.target.tile) : [];
    if (t.target.side === "alliance" && !t.asked && absorbers.length) {
      this.s.prompt = { kind: "absorb", target: t.target, n, heroes: absorbers.map((h) => h.id), ...(t.destroy ? { destroy: true } : {}), ...(t.pierce ? { pierce: true } : {}), ...(t.single ? { single: true } : {}) };
      return;
    }
    const { fell, shaken, removed } = lines.takeHits(this.s.rules, l, n, t);
    this.touch(t.target, fell + shaken + removed);
    if (removed) this.gone(t.target.side, removed);
    this.log(`${this.side(t.target.side)} ${LINE_NAME[t.target.line]} takes ${n}: ${[fell && `${tally(fell, "barricade")} lost`, shaken && `${shaken} shaken`, removed && `${removed} removed`].filter(Boolean).join(", ")}.`);
  }

  /** Remembers what a card did, for "same line" and "if anything changed". */
  private touch(t: { tile: string; line: Line }, n: number) { const m = (this.s.memo ??= { changed: 0 }); m.line = t.line; m.tile = t.tile; m.changed += n; }
  /** Units left the board. During some battles, enemy losses raise allied units. */
  private gone(side: Side, n: number) {
    const at = this.s.battle?.raise;
    if (side === "enemy" && at) this.push({ t: "effect", effect: { do: "addUnits", side: "alliance", line: "any", amount: n, shaken: true, where: { tile: at } }, ctx: {} });
  }

  private rollDone() {
    const s = this.s, r = s.roll!;
    r.open = false;
    const count = (f: string) => r.faces.filter((x) => x === f).length;
    const u = r.use, f = this.s.battle?.fight, e = u.kind === "attack" ? u.effect : null;
    const rolled = count("woe"), woe = f?.noWoe && e ? 0 : rolled * (r.woeTimes ?? 1);
    const hits = count("hit") + (e?.noDoubles ? 0 : 2) * count("double") + r.bonus + (e && f?.woeHits ? rolled : 0);
    (s.memo ??= { changed: 0 }).hits = hits;
    if (u.kind === "check") {
      const got = [...u.results].filter((x) => hits >= x.min).sort((a, b) => b.min - a.min)[0];
      this.log(`${tally(hits, "hit")}.`);
      return this.push(...this.effects(got?.effects ?? [], u.ctx));
    }
    if (u.kind === "attack") {
      const at = { tile: u.tile }, own = u.ctx.fight, after: Effect[] = [];
      if (hits) after.push(e!.as === "removal" ? { do: "removeUnits", side: e!.side, line: e!.line, amount: hits, where: at } : { do: "hit", side: e!.side, line: e!.line, amount: hits, where: at, ...(e!.destroy ? { destroy: true } : {}), ...(e!.pierce ? { pierce: true } : {}) });
      const mode = e!.woe ?? (own ? "attacker" : "none");
      if (woe && mode !== "none") after.push(
        mode === "alliance" || mode === "enemy" ? { do: "hit", side: mode, line: "any", amount: woe, where: at }
          : !own ? { do: "log", text: "Woe has nobody to strike." }
            : mode === "removes" ? { do: "removeUnits", side: own.side, line: own.line, amount: woe, where: at } : { do: "hit", side: own.side, line: own.line, amount: woe, where: at });
      return this.push(...this.effects(after, u.ctx));
    }
    const after: Task[] = woe ? [{ t: "stress", hero: u.hero, n: woe }] : [];
    const ctx: Ctx = { hero: u.hero, tile: u.tile };
    if (hits < u.difficulty) this.log(`${tally(hits, "hit")}, but ${u.difficulty} needed. The conflict fails.`);
    else {
      this.log(`${tally(hits, "hit")}, with ${u.difficulty} needed. Success!`);
      const tile = tileOf(s, u.tile);
      if (u.champion) {
        after.push(...this.defeat(tile, u.champion, ctx));
        // Only beating a champion by more than its difficulty earns equipment.
        if (hits > u.difficulty) after.push(...this.effects([{ do: "drawEquipment", who: "self", amount: 1 }], ctx));
      } else {
        const o = byId(tileDef(this.p, s, u.tile).objectives ?? [], u.objective!);
        if (!o.repeatable) tile.done.push(o.id);
        after.push(...this.effects(o.effects, ctx));
      }
    }
    this.push(...after);
  }

  // ---------- Battle phase ----------
  /** Where this turn's battle is fought: the active flank, unless the event moved it. */
  private battleTile(): string { return this.s.battle?.tile ?? this.s.activeFlank; }

  private battle() {
    const s = this.s, ev = s.turn.event ? byId(this.p.events, s.turn.event) : null, ctx: Ctx = { by: "event", hero: currentHero(s).id };
    s.turn.phase = "battle";
    s.roll = null;
    const wrapUp: Task[] = [
      { t: "control" }, ...this.effects(ev?.after ?? [], ctx),
      ...(ev?.keyMoment ? [{ t: "reshuffle" } as Task] : []), { t: "endTurn" },
    ];
    if (ev?.remove) s.secret.eventDiscard = s.secret.eventDiscard.filter((x, i, a) => i !== a.lastIndexOf(ev.id) || x !== ev.id);
    this.push(...this.effects(ev?.before ?? [], ctx), ...(ev && ev.battle !== "none" && ev.battle !== "draw-again" ? [{ t: "battleOn" } as Task] : []), ...wrapUp);
  }
  private battleOn(face?: number) {
    const s = this.s, ev = byId(this.p.events, s.turn.event!), allOut = ev.battle === "all-out", die = s.rules.skirmishDie;
    const tile = s.turn.battleTile ?? s.activeFlank;
    if (!this.inPlay(tile)) return;
    if (ev.pickFace && face === undefined && this.heroesOn(tile).length) {
      return this.ask(this.heroesOn(tile)[0].id, "This event lets you pick which line fights in the skirmish. Pick one, or leave it to the die?", [
        ...die.map((f, i) => ({ label: `${LINE_NAME[f.line]}${f.commander ? " and commanders" : ""}`, tasks: [{ t: "battleOn", face: i } as Task] })),
        { label: "Roll the die", tasks: [{ t: "battleOn", face: -1 }] },
      ]);
    }
    const f = face !== undefined && face >= 0 ? die[face] : allOut ? null : pick(s.secret.rng, die);
    s.battle = { kind: allOut ? "all-out" : "skirmish", tile, lines: f ? [f.line] : [...LINES], commanders: f ? f.commander : !ev.noCommanders, keep: [], card: null };
    const b = s.battle;
    this.show({ kind: "battle", tile: this.tileName(tile), lines: b.lines, commanders: b.commanders, allOut }, `${allOut ? "All-out battle" : `Skirmish (${LINE_NAME[b.lines[0]]}${b.commanders ? " and commanders" : ""})`} at ${this.tileName(tile)}.`);
    this.push(
      { t: "window", timing: "battleStart", tile },
      ...(b.commanders ? (["enemy", "alliance"] as Side[]).map((side): Task => ({ t: "commanders", side })) : []),
      ...b.lines.map((line): Task => ({ t: "fight", line })),
      { t: "spendTactics" },
    );
  }

  private fight(line: Line) {
    const s = this.s, tile = tileOf(s, this.battleTile());
    if (!tile.lines || tile.controlled) return;
    const side = attackerOf(s, tile, line);
    if (!side) return;
    const own = tile.lines, a = battleStrength(s, tile, "alliance", line), b = battleStrength(s, tile, "enemy", line);
    s.battle!.fight = { side, line, difference: Math.abs(a - b) };
    for (const x of SIDES) if (own[x][line].tactic) (s.battle!.counted ??= []).push({ side: x, line, n: own[x][line].tactic }); // they stay until the battle ends
    this.log(`${LINE_NAME[line]}: ${this.side("alliance")} ${a}, ${this.side("enemy")} ${b}. ${this.side(side)} attacks.`);
    this.push({ t: "reveal" });
  }
  /** Turns over the next unit card for the attacking line, or a chosen one. */
  private reveal(chosen?: string) {
    const s = this.s, f = s.battle?.fight;
    if (!f) return;
    const id = chosen ?? this.drawUnit(f.side, f.line);
    if (!id) return;
    const card = byId(this.p.unitCards, id);
    s.battle!.card = { id, difference: f.difference };
    s.roll = null; // dice from an earlier card are finished
    delete f.retarget; delete f.cancelled;
    this.show({ kind: "card", deck: "unit", title: card.name ?? `${this.side(f.side)} ${LINE_NAME[f.line]} attack`, text: card.text, sub: `${this.side(f.side)} ${LINE_NAME[f.line]}, ${f.difference} stronger`, side: f.side }, `${this.side(f.side)} ${LINE_NAME[f.line]}: ${card.name ? `${card.name}. ` : ""}${card.text}`);
    this.push({ t: "window", timing: "unitCard", tile: this.battleTile() }, { t: "resolve", card: id });
  }
  private drawUnit(side: Side, line: Line): string | null {
    const k = this.s.secret, deck = k.units[side], used = k.unitDiscard[side];
    if (!deck[line].length) { deck[line] = shuffle(k.rng, used[line]); used[line] = []; }
    const id = deck[line].pop();
    if (id) used[line].push(id);
    return id ?? null;
  }
  private resolve(id: string) {
    const f = this.s.battle?.fight;
    if (!f) return;
    const again = f.again ?? 0;
    f.again = 0;
    this.begin();
    const card = byId(this.p.unitCards, id);
    this.push(
      ...(f.cancelled ? [] : this.effects(card.effects, { ...(f.side === "enemy" ? { by: "enemy" as const } : {}), tile: this.battleTile(), fight: { side: f.side, line: f.line, difference: f.difference } })),
      ...Array.from({ length: again }, (): Task => ({ t: "reveal" })),
    );
  }

  /** A flank is controlled once the other side has no ready units there. The enemy wins if neither side has any. */
  private control() {
    const s = this.s;
    const ready = (t: TileState, side: Side) => LINES.reduce((n, l) => n + t.lines![side][l].ready, 0);
    for (const t of s.tiles) {
      if (!t.lines || t.controlled) continue;
      const side: Side | null = !ready(t, "alliance") ? "enemy" : !ready(t, "enemy") ? "alliance" : null;
      if (!side) continue;
      t.controlled = side;
      if (side === "enemy") { t.stop = true; t.wilderness = false; }
      this.show({ kind: "card", deck: "flank", title: this.tileName(t.id), text: `${this.side(side)} takes control of this flank.`, side }, `${this.side(side)} takes control of ${this.tileName(t.id)}.`);
      const loser: Side = side === "alliance" ? "enemy" : "alliance";
      for (const l of LINES) t.lines[loser][l] = { ready: 0, shaken: 0, tactic: 0, barricade: 0, fire: 0 };
      t.commanders = [];

      const open = s.tiles.filter((x) => x.lines && !x.controlled).map((x) => x.id);
      if (!open.length) return this.finish();
      this.push({ t: "control" }); // other flanks may also have fallen
      const near = tileDef(this.p, s, t.id).battle!.neighbors.filter((x) => this.inPlay(x)), dests = near.length ? near : open;
      const go = (to: string): Task => ({ t: "advance", from: t.id, to, side });
      if (dests.length === 1) this.push(go(dests[0]));
      else this.ask(side === "enemy" ? ENEMY : currentHero(s).id, `${this.tileName(t.id)} has fallen. Which flank do its flank token and one ${this.side(side)} unit of each type move to?`, dests.map((to) => ({ label: this.tileName(to), tile: to, tasks: [go(to)] })));
      return;
    }
  }
  /** The fallen flank's tokens and one unit of each type go to a neighboring flank. The rest stay behind. */
  private advance(t: Extract<Task, { t: "advance" }>) {
    const s = this.s, from = tileOf(s, t.from), to = tileOf(s, t.to);
    to.tokens = [...(to.tokens ?? []), ...(from.tokens ?? [])];
    from.tokens = [];
    const moved: string[] = [], arrive: Task[] = [];
    for (const l of LINES) {
      const a = from.lines![t.side][l], b = to.lines![t.side][l];
      const { ready, shaken } = lines.take(s.rules, a, Math.min(s.rules.advanceUnits ?? 1, capacity(s.rules, b) - units(b)));
      if (ready + shaken) arrive.push({ t: "units", target: { tile: t.to, side: t.side, line: l }, ready, shaken });
      if (ready + shaken) moved.push(`${ready + shaken} ${LINE_NAME[l]}`);
    }
    this.log(`${moved.length ? `${this.side(t.side)} ${moved.join(", ")} and the flank token move` : "The flank token moves"} to ${this.tileName(t.to)}.`);
    if (s.activeFlank === from.id) { s.activeFlank = to.id; this.log(`${this.tileName(t.to)} is now the active flank.`); }
    this.push(...arrive);
  }

  private finish() {
    const s = this.s;
    const o = (scenarioOf(this.p, s).outcomes ?? []).find((x) => test(this.p, s, x.when, { hero: currentHero(s).id, tile: currentHero(s).tile }));
    if (o) return this.end(o.result, o.text);
    const n = (side: Side) => s.tiles.filter((t) => t.controlled === side).length;
    const d = n("alliance") - n("enemy");
    this.end(d > 0 ? "win" : d === 0 ? "hold" : "loss", "Every flank is decided.");
  }
  private end(result: Result, text: string) {
    this.s.over = { result, text };
    this.log(`${{ win: "Victory", hold: "Hold", loss: "Defeat" }[result]}: ${text}`);
  }

  // ---------- Effects ----------
  private ask(hero: string, text: string, options: Option[]) {
    this.s.prompt = { kind: "choose", heroes: [hero], text, options };
  }

  /** The flanks (or tiles) a place stands for, and whether someone picks one of them. */
  private spots(w: Where, ctx: Ctx): { ids: string[]; choose?: boolean } {
    const s = this.s, open = s.tiles.filter((t) => this.inPlay(t.id)).map((t) => t.id);
    const here = ctx.tile ?? (ctx.hero && ctx.by !== "event" ? this.hero(ctx.hero).tile : s.activeFlank);
    const only = (xs: string[]) => xs.filter((x) => open.includes(x));
    if (typeof w === "object") return { ids: "tile" in w ? only([w.tile]) : "flank" in w ? only([flankAt(s, w.flank) ?? ""]) : tagged(this.p, s, w.tag) };
    switch (w) {
      case "here": return { ids: only([here]) };
      case "active": return { ids: only([s.activeFlank]) };
      case "all": return { ids: open };
      case "choose": return { ids: open, choose: true };
      case "neighbors": return { ids: only(flanksBeside(this.p, s, here)) };
      case "neighbor": return { ids: only(flanksBeside(this.p, s, here)), choose: true };
      case "same": return { ids: only([s.memo?.tile ?? here]) };
      case "wilderness": return { ids: open.filter((x) => tileOf(s, x).wilderness), choose: true };
      case "withHero": return { ids: open.filter((x) => this.heroesOn(x).length), choose: true };
      case "fewestAllies": {
        const n = (x: string) => LINES.reduce((k, l) => k + units(tileOf(s, x).lines!.alliance[l]), 0), low = Math.min(...open.map(n));
        return { ids: open.filter((x) => n(x) === low), choose: true };
      }
    }
  }
  /** Runs something at each place, or asks which one if there is a choice. `retry` is the same effect aimed at one tile. */
  private atSpots(w: Where, ctx: Ctx, chooser: string, ids: string[], choose: boolean, one: (tile: string) => Task[], none = "There is nothing here to affect.", why = ""): void {
    if (!ids.length) return this.log(none);
    if (!choose || ids.length === 1) return this.push(...ids.flatMap(one));
    this.ask(chooser, why ? `${why}: Which flank?` : "Which flank?", ids.map((id) => ({ label: this.tileName(id), note: this.flankNote(id), tile: id, tasks: one(id) })));
  }

  private effect(e: Effect, ctx: Ctx): void {
    const s = this.s, m = (s.memo ??= { changed: 0 });
    const hero = ctx.hero ?? currentHero(s).id;
    const chooser = this.enemyDecides(e, ctx) ? ENEMY : hero;
    const again = (x: Effect, c: Ctx = ctx): Task => ({ t: "effect", effect: x, ctx: c });

    if ("line" in e && "side" in e && "where" in e) return this.onLines(e, ctx, chooser);

    if ("who" in e && e.do !== "place") {
      const why = this.what(e, ctx);
      const pickFrom = (list: Hero[], text: string, then: (h: Hero) => Task[] = () => []) => this.ask(chooser, why ? `${why}: ${text}` : text, list.map((h) => ({ label: h.name, note: this.heroNote(h), tasks: [again({ ...e, who: "self" } as Effect, { ...ctx, hero: h.id }), ...then(h)] })));
      if (e.who === "choose") return pickFrom(s.heroes, "Which hero?");
      if (e.who === "choose2" || e.who === "others2") {
        const list = s.heroes.filter((h) => e.who === "choose2" || h.id !== hero), pairs = list.flatMap((a, i) => list.slice(i + 1).map((b) => [a, b]));
        if (!list.length) return;
        return this.ask(chooser, why ? `${why}: Which two heroes?` : "Which two heroes?", (pairs.length ? pairs : [list]).map((p) => ({ label: p.map((h) => h.name).join(" and "), tasks: p.map((h) => again({ ...e, who: "self" } as Effect, { ...ctx, hero: h.id })) })));
      }
      if (e.who === "chooseHere") {
        const here = this.who("here", ctx);
        return here.length > 1 ? pickFrom(here, "Which hero on this tile?") : this.push(...here.map((h) => again({ ...e, who: "self" } as Effect, { ...ctx, hero: h.id })));
      }
    }

    switch (e.do) {
      case "at": {
        const go = (tile: string): Task[] => this.effects(e.effects, { ...ctx, tile });
        if (typeof e.where === "object" && "champion" in e.where) { const id = e.where.champion; return this.push(...s.tiles.filter((t) => t.champions.includes(id)).flatMap((t) => go(t.id))); }
        const { ids, choose } = this.spots(e.where, ctx);
        const useful = choose ? ids.filter((id) => e.effects.some((x) => this.useful(x, id))) : ids;
        if (e.times && e.times > 1 && useful.length > e.times) {
          let sets: string[][] = [[]];
          for (const id of useful) sets = [...sets, ...sets.filter((x) => x.length < e.times!).map((x) => [...x, id])];
          return this.ask(chooser, `${this.what(e, ctx) || "This card"}: Which ${e.times} flanks?`, sets.filter((x) => x.length === e.times).map((x) => ({ label: x.map((id) => this.tileName(id)).join(" and "), tasks: x.flatMap(go) })));
        }
        return this.atSpots(e.where, ctx, chooser, useful, !!choose && !(e.times && e.times > 1), go, undefined, this.what(e, ctx));
      }
      case "asHero": {
        const here = this.heroesOn(ctx.tile ?? s.activeFlank), as = (h: Hero) => this.effects(e.effects, { ...ctx, by: undefined, hero: h.id });
        if (here.length < 2) return this.push(...here.flatMap(as));
        return this.ask(chooser, "Which hero on this tile does this?", here.map((h) => ({ label: h.name, note: this.heroNote(h), tasks: as(h) })));
      }
      case "rollLine": { const face = pick(s.secret.rng, s.rules.skirmishDie); m.line = face.line; return this.log(`The skirmish die shows ${LINE_NAME[face.line]}.`); }
      case "commander": case "commandPower": {
        const want = e.do === "commandPower" || e.set === "shaken", { ids, choose } = this.spots(e.where, ctx);
        const fits = ids.filter((id) => commandersOn(this.p, s, id, e.side).some((c) => c.ready === want));
        return this.atSpots(e.where, ctx, chooser, fits, !!choose, (id) => {
          if (choose && fits.length > 1) return [again({ ...e, where: { tile: id } } as Effect)];
          return this.commandersAct(e, id);
        }, `No ${want ? "ready" : "shaken"} ${this.side(e.side)} commander is there.`, this.what(e, ctx));
      }
      case "activeFlank": {
        const w = e.where, holder = typeof w === "object" && "tile" in w ? flankAt(s, tokenOf(tileDef(this.p, s, w.tile))) : null;
        const { ids, choose } = holder ? { ids: [holder], choose: false } : this.spots(w, ctx);
        const open = ids.filter((id) => this.inPlay(id));
        if (open.length === 1) { s.activeFlank = open[0]; m.tile = open[0]; return this.log(`${this.tileName(open[0])} is now the active flank.`); }
        return this.atSpots(w, ctx, hero, open, !!choose, (tile) => [again({ do: "activeFlank", where: { tile } })], "That flank isn't in this battle.", "Change the active flank, where this turn's battle is fought");
      }
      case "removeTokens": {
        const at = e.where === "here" ? this.spots("here", ctx).ids : this.spots("all", ctx).ids;
        const found = at.flatMap((tile) => SIDES.flatMap((side) => LINES.flatMap((line) => e.tokens.filter((k) => this.line({ tile, side, line })[k] > 0).map((token) => ({ tile, side, line, token })))));
        if (!found.length) return this.log("There are no tokens to remove.");
        return this.ask(chooser, `Remove which token?${more(e.amount)}`, [...found.map((x) => ({
          label: `${cap(x.token)}: ${this.lineName(x)}`,
          tasks: [again({ do: "token", token: x.token, side: x.side, line: x.line, amount: -1, where: { tile: x.tile } }), ...(e.amount > 1 ? [again({ ...e, amount: e.amount - 1 })] : [])],
        })), { label: "Done", tasks: [] }]);
      }
      case "moveTokens": {
        const tile = this.spots("here", ctx).ids[0];
        if (!tile || e.amount < 1) return;
        const all = SIDES.flatMap((side) => LINES.map((line) => ({ tile, side, line }))), from = all.filter((x) => this.line(x)[e.token] > 0);
        if (!from.length) return this.log("There are no such tokens here.");
        const give: Effect = { do: "token", token: e.token, side: "alliance", line: "infantry", amount: 1, where: { tile } };
        const moves = from.flatMap((a) => all.filter((b) => a !== b && affects(give, s.rules, this.line(b))).map((b) => ({ a, b })));
        const name = (x: HitTarget) => `${this.side(x.side)} ${LINE_NAME[x.line]}`;
        return this.ask(chooser, `Move which ${e.token} token, and where?${more(e.amount)}`, [...moves.map(({ a, b }) => ({
          label: `${name(a)} to ${name(b)}`,
          tasks: [again({ ...give, side: a.side, line: a.line, amount: -1 } as Effect), again({ ...give, side: b.side, line: b.line } as Effect), ...(e.amount > 1 ? [again({ ...e, amount: e.amount - 1 })] : [])],
        })), { label: "Done", tasks: [] }]);
      }
      case "rollCheck": return this.push({ t: "roll", n: this.amount(e.dice, ctx), label: ctx.hero ? `${this.hero(ctx.hero).name}'s roll` : "Roll", tile: ctx.tile ?? this.hero(hero).tile, use: { kind: "check", ctx, results: e.results } });

      // ---- unit cards and battles
      case "nextCard": if (s.battle?.fight) { if (e.later) s.battle.fight.again = (s.battle.fight.again ?? 0) + 1; else this.push({ t: "reveal" }); } return;
      case "pickCard": {
        const f = s.battle?.fight;
        if (!f) return;
        const seen = Array.from({ length: Math.min(e.from, s.secret.units[f.side][f.line].length + s.secret.unitDiscard[f.side][f.line].length) }, () => this.drawUnit(f.side, f.line)).filter((x) => x !== null);
        return this.ask(chooser, "Which unit card is revealed? The others are discarded.", seen.map((id) => { const c = byId(this.p.unitCards, id); return { label: `${c.name ? `${c.name}: ` : ""}${c.text}`, tasks: [{ t: "reveal", card: id }] }; }));
      }
      case "cancelCard": if (s.battle?.fight) { s.battle.fight.cancelled = true; this.log("The unit card is ignored."); } return;
      case "retarget": {
        const f = s.battle?.fight, tile = this.battleTile();
        if (!f) return;
        if (e.line === "any") { f.retarget = "any"; return this.log("Its hits may go to any units on the defending side."); }
        const foe: Side = f.side === "enemy" ? "alliance" : "enemy", open = LINES.filter((l) => units(this.line({ tile, side: foe, line: l })) > 0);
        return this.ask(chooser, "Which line should this unit card target instead?", open.map((line) => ({ label: LINE_NAME[line], tasks: [inner({ do: "aim", line }, ctx)] })));
      }
      case "fightRule": {
        const f = s.battle?.fight;
        if (!f) return;
        if (e.rule === "woeHits") f.woeHits = true;
        if (e.rule === "noWoe") f.noWoe = true;
        if (e.rule === "moreDice") f.moreDice = (f.moreDice ?? 0) + (e.amount ?? 1);
        if (e.rule === "destroy" && e.side) (f.destroy ??= []).push(e.side);
        return;
      }
      case "battleRule": {
        const b = s.battle;
        if (!b) return;
        if (e.rule === "ties") { b.ties = true; return this.log(`${this.side("alliance")} wins ties this battle.`); }
        if (e.rule === "attack") { b.attack = true; return this.log(`${this.side("alliance")} attacks on every line where it has units.`); }
        if (e.rule === "raise") { b.raise = this.hero(hero).tile; return this.log(`Each ${this.side("enemy")} unit removed this battle raises a shaken ${this.side("alliance")} unit.`); }
        s.stack = s.stack.filter((t) => t.t !== "fight" && t.t !== "commanders" && t.t !== "commander" && !(t.t === "window" && t.timing === "battleStart"));
        return this.log("The battle is skipped.");
      }

      // ---- heroes
      case "stress": { const n = this.amount(e.amount, ctx); return n ? this.push(...this.who(e.who, ctx).map((h): Task => ({ t: "stress", hero: h.id, n }))) : undefined; }
      case "shareHeal": {
        const hurt = this.who("here", ctx).filter((h) => h.stress > 0);
        if (!hurt.length || e.amount < 1) return;
        if (hurt.length === 1) return this.push({ t: "stress", hero: hurt[0].id, n: -e.amount });
        return this.ask(chooser, `Who recovers stress? You can share out ${e.amount}.`, [...hurt.flatMap((h) => Array.from({ length: Math.min(h.stress, e.amount) }, (_, i) => ({ label: `${h.name}: ${i + 1}`, tasks: [{ t: "stress", hero: h.id, n: -(i + 1) } as Task, again({ ...e, amount: e.amount - i - 1 })] }))), { label: "Done", tasks: [] }]);
      }
      case "returnCards": {
        const [h, ...rest] = this.who(e.who, ctx);
        if (!h) return;
        this.push(...rest.map((x) => again({ ...e, who: "self" }, { ...ctx, hero: x.id })));
        const back = h.discard.filter((c) => !e.not || cardDef(this.p, c.card).ability !== e.not);
        if (back.length && back.length <= e.amount) { for (const c of back) this.restore(h, c.uid); return this.log(`${h.name} returns ${tally(back.length, "card")}.`); }
        if (back.length) s.prompt = { kind: "returnCards", heroes: [h.id], max: e.amount, ...(e.not ? { not: e.not } : {}) };
        return;
      }
      case "removeCard": {
        const h = this.hero(hero), fits = [...h.discard, ...h.hand].filter((c) => { const a = cardDef(this.p, c.card).ability; return (!e.ability || a === e.ability) && (!e.not || a !== e.not); });
        const kinds = [...new Map(fits.map((c) => [c.card, c])).values()].map((c) => h.discard.find((x) => x.card === c.card) ?? c); // a discarded copy goes first
        if (!kinds.length) return this.log(`${h.name} has no card to remove.`);
        const out = (c: CardInst) => { this.take(h.discard.includes(c) ? h.discard : h.hand, c.uid); this.log(`${h.name} removes ${cardDef(this.p, c.card).name} from the game.`); };
        if (kinds.length === 1) return out(kinds[0]);
        return this.ask(h.id, "Which card do you lose for the rest of the battle?", kinds.map((c) => ({ label: `${cardDef(this.p, c.card).name}${h.discard.includes(c) ? " (used)" : ""}`, tasks: [{ t: "effect", effect: { do: "removeCard", ability: cardDef(this.p, c.card).ability! }, ctx }] })));
      }
      case "discardFor": {
        const h = this.hero(hero), hand = [...new Map(handOf(s, h).map((c) => [c.card, c])).values()];
        if (!hand.length) return;
        return this.ask(h.id, `Use an ability card to add to this effect?${this.what(e.effects[0], { ...ctx, step: undefined }) ? ` Each card: ${this.what(e.effects[0], { ...ctx, step: undefined })}.` : ""}`, [...hand.map((c) => ({ label: cardDef(this.p, c.card).name, tasks: [inner({ do: "discardExtra", effects: e.effects, uid: c.uid, more: (e.most ?? 99) - 1 }, ctx)] })), { label: "No", tasks: [] }]);
      }
      case "drawEquipment":
        for (const h of this.who(e.who, ctx)) for (let i = 0; i < e.amount; i++) {
          const card = s.secret.equipment.pop();
          if (!card) return this.log("The equipment deck is empty.");
          this.gain(h, card);
        }
        return;
      case "pickEquipment": {
        const [h, ...rest] = this.who(e.who, ctx);
        if (!h) return;
        this.push(...rest.map((x) => again({ ...e, who: "self" }, { ...ctx, hero: x.id })));
        const drawn = s.secret.equipment.splice(-e.from);
        if (!drawn.length) return this.log("The equipment deck is empty.");
        return this.ask(h.id, `Which equipment card does ${h.name} keep? The others are discarded.`, drawn.map((card) => ({ label: `${cardDef(this.p, card).name}: ${cardDef(this.p, card).text}`, tasks: [{ t: "gain", hero: h.id, card }] })));
      }
      case "gainHonor": {
        const inPlay = [...(s.honor ?? []), ...(s.honorDiscard ?? [])].map((c) => c.card), left = (this.p.honor ?? []).filter((c) => !inPlay.includes(c.id));
        if (!left.length || e.amount < 1) return this.log("Every honor card is in play.");
        return this.ask(hero, `Which honor card does your team get?${more(e.amount)}`, left.map((c) => ({ label: `${c.name} (${c.ability.toUpperCase()})`, tasks: [inner({ do: "takeHonor", more: e.amount - 1, card: c.id }, ctx)] })));
      }
      case "moveSilently": s.turn.noLeaveStress = true; if (!e.stops) s.turn.silent = true; return;
      case "remoteEncounter": s.turn.remote = true; return this.log("Encounters work on any tile without a champion this turn.");
      case "succeed": {
        const h = this.hero(hero), t = tileOf(s, h.tile), def = tileDef(this.p, s, h.tile), options: Option[] = [];
        const add = (label: string, tasks: Task[]) => options.push({ label, tasks });
        for (const id of new Set(t.champions)) if (byId(this.p.champions, id).ability === e.ability) add(`Defeat ${byId(this.p.champions, id).name}`, [again({ do: "defeatChampion", champion: id })]);
        for (const o of def.objectives ?? []) if (o.ability === e.ability && (o.repeatable || !t.done.includes(o.id)) && (!o.requires || test(this.p, s, o.requires, { tile: h.tile, hero })) && (o.kind === "conflict" || !t.champions.length)) add(o.name, [inner({ do: "objective", id: o.id }, { ...ctx, tile: h.tile })]);
        if (!t.champions.length) {
          if (def.power?.ability === e.ability) add(def.power.name, this.effects(def.power.effects, { ...ctx, tile: h.tile }));
          for (const c of commandersOn(this.p, s, h.tile, "alliance")) if (!c.ready && byId(this.p.commanders, c.id).refresh?.ability === e.ability) add(`Refresh ${byId(this.p.commanders, c.id).name}`, [again({ do: "commander", side: "alliance", set: "ready", where: "here" })]);
        }
        need(options.length, `There is no ${e.ability.toUpperCase()} conflict or encounter on this tile.`);
        return options.length === 1 ? this.push(...options[0].tasks) : this.ask(hero, "Which one automatically succeeds?", options);
      }
      case "gainActions": s.turn.actions = Math.max(0, s.turn.actions + e.amount); return;
      case "moveHero": for (const h of this.who(e.who, ctx)) { h.tile = e.tile; this.log(`${h.name} moves to ${this.tileName(e.tile)}.`); } return;
      case "place": return this.placeHero(e, ctx, hero);
      case "step": {
        const [h, ...rest] = this.who(e.who, ctx);
        if (!h) return;
        this.push(...rest.map((x) => again({ ...e, who: "self" }, { ...ctx, hero: x.id })));
        if (h === currentHero(s) && s.turn.stopped) return this.log(`${h.name} can't move again this turn.`);
        const left = e.amount ?? 1, stress = leaveStress(this.p, s, h.tile);
        return this.ask(h.id, `Where does ${h.name} move?${left > 1 ? ` You can move up to ${left} tiles, one at a time.` : ""}${stress ? ` Leaving this tile costs ${stress} stress.` : ""}`, [...adjacent(this.p, s, h.tile).filter((t) => !blocked(this.p, s, h.tile, t)).map((tile) => ({
          label: this.tileName(tile), tile,
          tasks: [inner({ do: "walk", tile, stress }, { ...ctx, hero: h.id }), ...(left > 1 ? [again({ ...e, who: "self", amount: left - 1 }, { ...ctx, hero: h.id })] : [])],
        })), ...((e.amount ?? 1) > 1 ? [{ label: "Stop here", tasks: [] }] : [])]);
      }

      // ---- dice
      case "addDice":
        if (s.roll?.open) { for (let i = 0; i < e.amount; i++) s.roll.faces.push(pick(s.secret.rng, s.rules.battleDie)); this.diceNow(`${e.amount} more`); }
        return;
      case "rerollDice": if (s.roll?.open) s.prompt = { kind: "dice", heroes: [chooser], max: e.amount }; return;
      case "ignoreDice": if (s.roll?.open) s.prompt = { kind: "dice", heroes: [chooser], max: e.amount, ignore: true }; return;
      case "addHits": if (s.roll?.open) {
          const n = e.amount === "halfStress" ? Math.ceil(this.hero(hero).stress / 2) : e.amount;
          s.roll.bonus += n;
          this.showDice(`+${tally(n, "hit")}.`, `+${tally(n, "hit")}`);
        }
        return;
      case "setDice": {
        const r = s.roll;
        if (!r?.open || e.amount < 1) return;
        const kinds = [...new Set(r.faces)];
        return this.ask(hero, `Which die do you change?${more(e.amount)}`, [...kinds.flatMap((from) => e.to.filter((to) => to !== from).map((to) => ({
          label: `${FACE_NAME[from]} to ${FACE_NAME[to]}`,
          tasks: [inner({ do: "oneDie", from, to }, ctx), ...(e.amount > 1 ? [again({ ...e, amount: e.amount - 1 })] : [])],
        }))), { label: "Leave them", tasks: [] }]);
      }
      case "changeDice": {
        if (!s.roll?.open) return;
        s.roll.faces = s.roll.faces.map((f) => (f === e.from ? e.to : f));
        return this.diceNow(`${FACE_NAME[e.from]} to ${FACE_NAME[e.to]}`);
      }
      case "doubleWoe": if (s.roll?.open) { s.roll.woeTimes = (s.roll.woeTimes ?? 1) * 2; this.showDice("Each Woe counts twice.", "Each Woe counts twice"); } return;

      // ---- map
      case "champion": {
        const spot = e.tile;
        if (typeof spot === "object" || spot === "nearActive" || spot === "nearAny") return this.atChampionSpot(spot, ctx, chooser, (tile) => again({ ...e, tile }), this.what(e, ctx));
        const at = this.place(spot, ctx), t = tileOf(s, at), pool = this.p.champions;
        if (e.champion === null) { t.champions = []; return this.log(`No champions remain at ${this.tileName(at)}.`); }
        if (e.champion === "random" && !pool.length) return this.log("There are no champions to add.");
        const c = e.champion === "random" ? pick(s.secret.rng, pool) : byId(this.p.champions, e.champion);
        t.champions.push(c.id);
        m.changed++;
        return this.show({ kind: "card", deck: "champion", title: c.name, text: `Appears at ${this.tileName(at)}. ${c.ability.toUpperCase()} conflict, difficulty ${c.difficulty}.`, side: "enemy" }, `${c.name} appears at ${this.tileName(at)}.`);
      }
      case "moveChampion": {
        const spot = e.tile;
        if (typeof spot === "object" || spot === "nearActive" || spot === "nearAny") return this.atChampionSpot(spot, ctx, chooser, (tile) => again({ ...e, tile }), this.what(e, ctx));
        const from = s.tiles.find((t) => t.champions.includes(e.champion)), at = this.place(spot, ctx);
        if (!from) return;
        from.champions.splice(from.champions.indexOf(e.champion), 1);
        tileOf(s, at).champions.push(e.champion);
        return this.log(`${byId(this.p.champions, e.champion).name} moves to ${this.tileName(at)}.`);
      }
      case "defeatChampion": {
        const at = e.at ?? ctx.tile ?? this.hero(hero).tile;
        const found = s.tiles.filter((t) => e.anywhere || t.id === at).flatMap((t) => [...new Set(t.champions)].map((id) => ({ t, id }))).filter((x) => (!e.champion || x.id === e.champion) && (!e.difficulty || byId(this.p.champions, x.id).difficulty === e.difficulty));
        if (!found.length) return this.log("There is no such champion.");
        if (found.length > 1) return this.ask(hero, "Which champion is defeated?", found.map(({ t, id }) => ({ label: `${byId(this.p.champions, id).name}${e.anywhere ? `, ${this.tileName(t.id)}` : ""}`, tasks: [again({ do: "defeatChampion", champion: id, at: t.id, ...(e.stress ? { stress: true } : {}) })] })));
        return this.push(...(e.stress ? [{ t: "stress", hero, n: byId(this.p.champions, found[0].id).difficulty } as Task] : []), ...this.defeat(found[0].t, found[0].id, { ...ctx, hero }));
      }
      case "warEngine": tileOf(s, e.tile).warEngine = e.engine; return this.log(e.engine ? `${byId(this.p.warEngines ?? [], e.engine).name} is now at ${this.tileName(e.tile)}.` : `The war engine at ${this.tileName(e.tile)} is gone.`);
      case "warEngines": return this.enginesLeft(s.tiles.filter((t) => t.warEngine).map((t) => t.id), ctx);
      case "stopToken": { const t = tileOf(s, this.place(e.tile, ctx)); t.stop = e.on; if (e.on) t.wilderness = false; return; }
      case "wilderness": {
        const t = tileOf(s, this.place(e.tile, ctx)), used = s.tiles.filter((x) => x.wilderness && !tileDef(this.p, s, x.id).wilderness).length;
        need(!e.on || !e.limit || used < e.limit, "Every wilderness token is already in play.");
        t.wilderness = e.on;
        if (e.on) t.stop = false;
        return this.log(`${this.tileName(t.id)} ${e.on ? "becomes" : "is no longer"} wilderness.`);
      }
      case "keepTactics": if (s.battle) { s.battle.keep.push(e.side); this.log(`${this.side(e.side)} tactic tokens are kept this battle.`); } return;

      // ---- story
      case "special": {
        const x = (scenarioOf(this.p, s).special ?? []).find((k) => k.id === e.id);
        if (!x) return this.log("This has no effect in this scenario.");
        this.log(x.text);
        return this.push(...this.effects(x.effects, ctx));
      }
      case "flag": s.flags[e.flag] = (e.set ?? s.flags[e.flag] ?? 0) + (e.add === undefined ? 0 : this.amount(e.add, ctx)); return;
      case "addEvent": {
        const k = s.secret;
        if (e.discard) { need(![...k.events, ...k.eventDiscard].includes(e.event), "That event is already in play."); k.eventDiscard.unshift(e.event); return this.log(`${byId(this.p.events, e.event).name} goes into the event discard pile.`); }
        k.events.push(e.event); shuffle(k.rng, k.events); return;
      }
      case "drawAgain": s.turn.again = true; if (e.remove) s.turn.remove = true; return;
      case "orderEvents": {
        const k = s.secret;
        const seen = k.events.splice(-e.from).reverse(); // the next card first
        if (seen.length < 2) { k.events.push(...seen); return; }
        return this.orderEvents(seen, [], hero, ctx);
      }
      case "keyMoment": {
        if (s.keyMoment >= MAX_KEY_MOMENT) return;
        const all = scenarioOf(this.p, s).keyMoments, k = all[s.keyMoment++]; // a scenario may leave later moments empty
        const text = k?.text ?? "Nothing happens in this scenario.";
        this.show({ kind: "keyMoment", value: s.keyMoment, text }, `Key moment ${s.keyMoment}: ${text}`);
        // The scenario always ends once its final key moment has been read.
        return this.push(...this.effects(k?.effects ?? [], ctx), ...(k && s.keyMoment === all.length ? [again({ do: "end" })] : []));
      }
      case "choose": return this.ask(chooser, e.prompt === "Choose one" && ctx.source?.kind === "card" ? `${ctx.source.title}: Choose one` : e.prompt, e.options.map((o) => ({ label: o.label, tasks: this.effects(o.effects, ctx) })));
      case "if": return this.push(...this.effects(test(this.p, s, e.when, { hero, tile: ctx.tile ?? (ctx.by ? s.activeFlank : this.hero(hero).tile) }) ? e.then : e.else ?? [], ctx));
      case "log": return this.log(e.text);
      case "end": return e.result ? this.end(e.result, e.text ?? "") : this.finish();
    }
    this.internal(e as unknown as Internal, ctx, hero);
  }

  /** Follow-up steps the engine queues for itself. Packs can't contain these. */
  private internal(e: Internal, ctx: Ctx, hero: string) {
    const h = this.hero(hero), s = this.s;
    switch (e.do) {
      case "walk": return this.walk(h, e.tile, e.stress);
      case "bring": { const x = this.hero(e.hero); x.tile = e.tile; return this.log(`${x.name} comes along.`); }
      case "discardExtra": this.discard(h, e.uid); return this.push(...this.effects(e.effects, ctx), ...(e.more > 0 ? [{ t: "effect", effect: { do: "discardFor", effects: e.effects, most: e.more }, ctx } as Task] : []));
      case "takeHonor":
        (s.honor ??= []).push({ uid: `c${s.secret.nextUid++}`, card: e.card });
        this.log(`${cardDef(this.p, e.card).name} is in play.`);
        return e.more ? this.push({ t: "effect", effect: { do: "gainHonor", amount: e.more }, ctx }) : undefined;
      case "aim": if (s.battle?.fight) { s.battle.fight.retarget = e.line; this.log(`The card now targets the ${LINE_NAME[e.line]} line.`); } return;
      case "oneDie": {
        const i = s.roll?.open ? s.roll.faces.indexOf(e.from) : -1;
        if (i < 0) return;
        s.roll!.faces[i] = e.to;
        return this.diceNow(`${FACE_NAME[e.from]} to ${FACE_NAME[e.to]}`);
      }
      case "arrange": return this.orderEvents(e.left, e.done, hero, ctx);
      case "enginesLeft": return this.enginesLeft(e.tiles, ctx);
      case "objective": {
        const tile = tileOf(this.s, ctx.tile!), o = byId(tileDef(this.p, this.s, tile.id).objectives ?? [], e.id);
        if (!o.repeatable) tile.done.push(o.id);
        this.log(`${h.name} completes ${o.name}.`);
        return this.push(...this.effects(o.effects, ctx));
      }
    }
  }
  private enginesLeft(tiles: string[], ctx: Ctx): void {
    if (tiles.length < 2) return this.push(...tiles.map((tile): Task => ({ t: "engine", tile })));
    this.ask(ENEMY, "Which war engine acts next?", tiles.map((tile) => ({
      label: `${byId(this.p.warEngines ?? [], tileOf(this.s, tile).warEngine!).name}, ${this.tileName(tile)}`, tile,
      tasks: [{ t: "engine", tile } as Task, inner({ do: "enginesLeft", tiles: tiles.filter((x) => x !== tile) }, ctx)],
    })));
  }
  private orderEvents(left: string[], done: string[], hero: string, ctx: Ctx): void {
    if (left.length === 1) { this.s.secret.events.push(...[...done, ...left].reverse()); return this.log(`${this.hero(hero).name} arranges the next events.`); }
    this.ask(hero, `Which event comes ${["first", "second", "third", "next"][Math.min(done.length, 3)]}?`, left.map((id, i) => ({ label: `${byId(this.p.events, id).name}: ${byId(this.p.events, id).text}`, tasks: [inner({ do: "arrange", left: left.filter((_, n) => n !== i), done: [...done, id] }, ctx)] })));
  }
  private diceNow(note: string) { this.showDice(`Dice are now: ${this.s.roll!.faces.map((f: Face) => FACE_NAME[f]).join(", ") || "None left"}.`, note); }

  private atChampionSpot(spot: ChampionSpot, ctx: Ctx, chooser: string, one: (tile: string) => Task, why: string) {
    const s = this.s;
    if (typeof spot === "object") return this.push(...tagged(this.p, s, spot.tag).map(one));
    const flanks = spot === "nearActive" ? [s.activeFlank] : s.tiles.filter((t) => t.lines).map((t) => t.id);
    const ids = [...new Set(flanks.flatMap((f) => adjacent(this.p, s, f)))].filter((id) => !tileOf(s, id).lines);
    if (ids.length < 2) return this.push(...ids.map(one));
    this.ask(chooser, `${why}: Which tile?`, ids.map((id) => ({ label: this.tileName(id), tile: id, tasks: [one(id)] })));
  }

  /** Puts a hero on another tile. This isn't a move, so stop tiles and champions don't matter. */
  private placeHero(e: Extract<Effect, { do: "place" }>, ctx: Ctx, hero: string): void {
    const s = this.s, me = this.hero(hero), here = ctx.tile ?? me.tile;
    if (e.who === "other") {
      const others = s.heroes.filter((h) => h !== me && h.tile !== here);
      if (!others.length) return this.log("There is no other hero to place.");
      return this.ask(hero, `Which hero joins you at ${this.tileName(here)}?`, others.map((h) => ({ label: h.name, tasks: [{ t: "effect", effect: { do: "moveHero", who: "self", tile: here }, ctx: { ...ctx, hero: h.id } } as Task] })));
    }
    const near = e.within ? within(this.p, s, me.tile, e.within) : s.tiles.map((t) => t.id).filter((id) => id !== me.tile);
    const ids = e.to === "here" ? [here] : near.filter((id) => { const t = tileOf(s, id), battle = !!t.lines; return e.to === "any" || (e.to === "battle" ? battle : e.to === "wilderness" ? t.wilderness : battle && t.wilderness); });
    need(ids.length, "There is no such tile to go to.");
    const go = (id: string, h: Hero): Task => ({ t: "effect", effect: { do: "moveHero", who: "self", tile: id }, ctx: { ...ctx, hero: h.id } });
    const friends = e.bring ? this.heroesOn(me.tile).filter((h) => h !== me) : [];
    const then = (id: string) => this.effects(e.then ?? [], { ...ctx, tile: id });
    if (ids.length === 1 && !friends.length) return this.push(go(ids[0], me), ...then(ids[0]));
    this.ask(hero, `Which tile does ${me.name} go to?`, ids.map((id) => ({ label: this.tileName(id), tile: id, tasks: [
      ...(friends.length ? [{ t: "effect", effect: { do: "choose", by: "heroes", prompt: "Who comes along?", options: [...friends.map((h) => ({ label: h.name, effects: [{ do: "bring", hero: h.id, tile: id } as unknown as Effect] })), { label: "Nobody", effects: [] }] }, ctx } as Task] : []),
      go(id, me), ...then(id),
    ] })));
  }

  private commandersAct(e: Extract<Effect, { do: "commander" | "commandPower" }>, tile: string): Task[] {
    const list = commandersOn(this.p, this.s, tile, e.side);
    if (e.do === "commandPower") return list.filter((c) => c.ready).map((c) => ({ t: "commander", id: c.id, tile }));
    for (const c of list) if (c.ready !== (e.set === "ready")) { c.ready = !c.ready; this.s.memo!.changed++; this.log(`${byId(this.p.commanders, c.id).name} is ${e.set}.`); }
    return [];
  }

  // ---------- Effects on lines ----------
  /** Finds the flank, then the line or lines, and applies the effect to each. */
  private onLines(e: LineEffect, ctx: Ctx, chooser: string): void {
    const s = this.s, { ids, choose } = this.spots(e.where, ctx), here = typeof e.where === "object" && "tile" in e.where;
    const again = (x: Partial<LineEffect>, c: Ctx = ctx): Task => ({ t: "effect", effect: { ...e, ...x } as Effect, ctx: c });
    if (!here) {
      const useful = choose ? ids.filter((id) => this.useful(e, id)) : ids;
      return this.atSpots(e.where, ctx, chooser, useful, !!choose, (tile) => [again({ where: { tile } })], "There are no units here to affect.", this.what(e, ctx));
    }
    const tile = ids[0];
    if (!tile) return this.log("There are no units here to affect.");
    const at = (l: Line) => this.line({ tile, side: e.side, line: l }), f = s.battle?.fight;
    // A response may have turned the revealed card against another line.
    if (ctx.fight && !ctx.aimed && f?.retarget && e.side !== ctx.fight.side && (e.do === "hit" || e.do === "roll" || e.do === "shakeUnits")) return this.push(again({ line: f.retarget }, { ...ctx, aimed: true }));
    if (e.do === "roll") {
      // A single known line is named with the dice. Anything else is settled once the hits are known.
      const n = this.amount(e.dice, ctx) + (ctx.fight ? f?.moreDice ?? 0 : 0), known = (LINES as readonly string[]).includes(e.line);
      if (n > 0) this.push({ t: "roll", n, label: known ? `Attack on ${this.side(e.side)} ${LINE_NAME[e.line as Line]}` : `Attack on ${this.side(e.side)} at ${this.tileName(tile)}`, tile, use: { kind: "attack", effect: e, tile, ctx } });
      return;
    }
    const n = "amount" in e ? this.amount(e.amount, ctx, { tile, side: e.side, line: e.line as Line }) : 0;
    if ("amount" in e && !n && !this.varies(e.amount)) return;
    const fits = LINES.filter((l) => this.allowed(e, at(l)) && affects(e, s.rules, at(l)));
    const count = (l: Line, k: LineRef) => { const x = at(l); return k === "mostReady" ? x.ready : k === "mostShaken" ? x.shaken : k === "mostBare" ? units(x) - x.barricade : units(x); };
    const askLine = (list: readonly Line[], one?: number) => {
      const go = (line: Line) => [again({ line, ...(one ? { amount: one } : {}) } as Partial<LineEffect>)];
      if (!list.length) return this.log("No line can be affected.");
      if (list.length === 1) return this.push(...go(list[0]));
      return this.ask(chooser, `${this.what(one ? { ...e, amount: one } as Effect : e, ctx)}: Which ${this.side(e.side)} line at ${this.tileName(tile)}?`, list.map((line) => ({ label: LINE_NAME[line], note: this.lineNote(at(line)), tasks: go(line) })));
    };
    switch (e.line) {
      case "all": return this.push(...LINES.filter((l) => this.allowed(e, at(l))).map((line) => again({ line })));
      case "attacking": return this.push(...LINES.filter((l) => attackerOf(s, tileOf(s, tile), l) === e.side && units(at(l))).map((line) => again({ line })));
      case "same": return s.memo?.line ? this.push(again({ line: s.memo.line })) : undefined;
      case "skirmish": {
        const face = pick(s.secret.rng, s.rules.skirmishDie);
        this.log(`The skirmish die shows ${LINE_NAME[face.line]}.`);
        s.memo!.line = face.line; s.memo!.tile = tile;
        return this.push(again({ line: face.line }));
      }
      case "choose": return askLine(fits);
      case "fewest": { const low = Math.min(...fits.map((l) => count(l, "fewest"))); return askLine(fits.filter((l) => count(l, "fewest") === low)); }
      case "most": case "mostReady": case "mostShaken": case "mostBare": { const k = e.line, top = Math.max(...fits.map((l) => count(l, k))); return askLine(fits.filter((l) => count(l, k) === top)); }
      case "choose2": {
        if (fits.length < 3) return fits.length ? this.push(...fits.map((line) => again({ line }))) : this.log("No line can be affected.");
        return this.ask(chooser, `${this.what(e, ctx)}: Which two ${this.side(e.side)} lines at ${this.tileName(tile)}?`, fits.flatMap((a, i) => fits.slice(i + 1).map((b) => ({ label: `${LINE_NAME[a]} and ${LINE_NAME[b]}`, tasks: [again({ line: a }), again({ line: b })] }))));
      }
      case "any": {
        if (!fits.length) return this.log("There are no units here to affect.");
        const room = (l: Line) => roomFor(e, s.rules, at(l), n), sign = Math.sign(n) || 1, total = Math.min(Math.abs(n), fits.reduce((k, l) => k + room(l), 0));
        if (fits.length === 1) return this.push(again({ line: fits[0], amount: sign * total } as Partial<LineEffect>));
        if (total === fits.reduce((k, l) => k + room(l), 0)) return this.push(...fits.map((line) => again({ line, amount: sign * room(line) } as Partial<LineEffect>)));
        let ways: number[][] = [[]];
        for (const l of fits) ways = ways.flatMap((w) => { const left = total - w.reduce((a, b) => a + b, 0); return Array.from({ length: Math.min(left, room(l)) + 1 }, (_, k) => [...w, k]); });
        if (total === 1) return askLine(fits.filter((l) => room(l) > 0), sign);
        ways = ways.filter((w) => w.reduce((a, b) => a + b, 0) === total).reverse().sort((a, b) => Math.max(...b) - Math.max(...a));
        const text = `${this.what({ ...e, amount: sign * total } as Effect, ctx)}: How do you share them between the ${this.side(e.side)} lines at ${this.tileName(tile)}?`;
        if (ways.length <= 10) return this.ask(chooser, text, ways.map((w) => ({ label: w.map((k, i) => (k ? `${k} ${LINE_NAME[fits[i]]}` : "")).filter(Boolean).join(", "), tasks: w.flatMap((k, i) => (k ? [again({ line: fits[i], amount: sign * k } as Partial<LineEffect>)] : [])) })));
        return this.ask(chooser, `${text} Choose one line at a time.`, fits.map((line) => ({ label: LINE_NAME[line], note: this.lineNote(at(line)), tasks: [again({ line, amount: sign } as Partial<LineEffect>), again({ amount: sign * (total - 1) } as Partial<LineEffect>)] })));
      }
    }
    this.onLine(e, n, { tile, side: e.side, line: e.line }, ctx, chooser);
  }

  /** Applies an effect to one known line. */
  private onLine(e: LineEffect, n: number, t: HitTarget, ctx: Ctx, chooser: string): void {
    const s = this.s, l = this.line(t);
    const say = (k: number, what: string) => { this.touch(t, k); this.log(`${this.lineName(t)}: ${k} ${what}.`); };
    switch (e.do) {
      case "hit": {
        const destroy = e.destroy || (ctx.fight && s.battle?.fight?.destroy?.includes(t.side));
        s.memo!.line = t.line; s.memo!.tile = t.tile;
        return this.push({ t: "hit", target: t, n, ...(destroy ? { destroy: true } : {}), ...(e.pierce ? { pierce: true } : {}), ...(e.single ? { single: true } : {}) });
      }
      case "addUnits": return this.push({ t: "units", target: t, ready: e.shaken ? 0 : n, shaken: e.shaken ? n : 0, ...(ctx.hero ? { hero: ctx.hero } : {}) });
      case "refreshUnits": return say(lines.refresh(s.rules, l, n), "refreshed");
      case "removeUnits": { const k = lines.remove(s.rules, l, n); say(k, "removed"); if (k) this.gone(t.side, k); return; }
      case "shakeUnits": {
        const k = lines.shake(s.rules, l, n);
        if (e.discount && s.battle && k) (s.battle.discount ??= []).push({ ...t, n: k });
        return say(k, "shaken");
      }
      case "ignoreShaken":
        if (!s.battle) return;
        (s.battle.ignoreShaken ??= []).push(t);
        return this.log(`Shaken ${this.side(t.side)} ${LINE_NAME[t.line]} units don't count this battle.`);
      case "token": {
        const signed = (k: number) => `${k > 0 ? "+" : ""}${k}`;
        if (e.token === "tactic") {
          const had = l.tactic;
          l.tactic = units(l) ? Math.max(0, had + n) : 0;
          this.touch(t, Math.abs(l.tactic - had));
          return this.log(`${this.lineName(t)}: ${signed(l.tactic - had)} tactic ${Math.abs(l.tactic - had) === 1 ? "token" : "tokens"}.`);
        }
        if (e.token === "barricade") { const k = lines.barricade(s.rules, l, n); this.touch(t, Math.abs(k)); return this.log(`${this.lineName(t)}: ${signed(k)} ${Math.abs(k) === 1 ? "barricade" : "barricades"}.`); }
        if (n < 0) { for (let i = n; i < 0; i++) lines.douse(s.rules, l); this.touch(t, -n); return this.log(`${this.lineName(t)}: Fire put out.`); }
        // Each fire burns half a line, and someone picks which half.
        const free = lines.freeBlocks(s.rules, l);
        if (!free.length) return;
        if (n > 1) this.push({ t: "effect", effect: { ...e, amount: n - 1 }, ctx });
        const task = (block: number): Task => ({ t: "burn", target: t, block });
        if (free.length === 1) return this.push(task(free[0].block));
        return this.ask(chooser, `Which half of the ${this.side(t.side)} ${LINE_NAME[t.line]} line at ${this.tileName(t.tile)} burns? Units there are removed.`, free.map((b) => ({ label: `The ${this.blockName(b.block)}: ${tally(b.units, "unit")} there`, tasks: [task(b.block)] })));
      }
    }
  }
  private allowed(e: LineEffect, l: LineState) { return units(l) >= (e.having?.min ?? 0) && units(l) <= (e.having?.max ?? Infinity); }
  /** Whether an effect could do anything on a flank, so players are only offered useful choices. */
  private useful(e: Effect, tile: string): boolean {
    if (!("line" in e && "side" in e && "where" in e) || !this.inPlay(tile)) return true;
    if (e.where !== "here" && e.where !== "choose" && e.where !== "neighbor" && e.where !== "wilderness" && e.where !== "withHero") return true;
    const list = (LINES as readonly string[]).includes(e.line) ? [e.line as Line] : LINES;
    return list.some((line) => { const l = this.line({ tile, side: e.side, line }); return this.allowed(e, l) && affects(e, this.s.rules, l); });
  }

  /** What an effect does, to open a question with. Empty if there is nothing useful to say. */
  private what(e: Effect | undefined, ctx: Ctx): string {
    if (ctx.step) return ctx.step;
    if (!e) return "";
    const S = "side" in e && e.side ? this.side(e.side) : "", raw = "amount" in e ? e.amount : undefined;
    const n = typeof raw === "number" ? raw : raw === undefined || raw === "halfStress" || this.varies(raw) ? null : this.amount(raw, ctx);
    const some = (one: string, many = `${one}s`) => (n === null ? many : Math.abs(n) >= 20 ? `all ${many}` : tally(Math.abs(n), one, many));
    switch (e.do) {
      case "hit": return `Apply ${some("hit")}`;
      case "roll": return "Attack";
      case "addUnits": return `Add ${some(`${e.shaken ? "shaken " : ""}${S} unit`)}`;
      case "removeUnits": return `Remove ${some(`${S} unit`)}`;
      case "shakeUnits": return `Shake ${some(`${S} unit`)}`;
      case "refreshUnits": return `Refresh ${some(`${S} unit`)}`;
      case "ignoreShaken": return `Ignore shaken ${S} units`;
      case "token": return `${n !== null && n < 0 ? "Remove" : "Place"} ${some(`${S} ${e.token}${e.token === "barricade" ? "" : " token"}`)}`;
      case "stress": return n !== null && n < 0 ? `Recover ${-n} stress` : `Take ${n ?? ""} stress`.replace("  ", " ");
      case "drawEquipment": return `Draw ${some("equipment card")}`;
      case "pickEquipment": return `Look at ${e.from} equipment cards and keep one`;
      case "returnCards": return `Take back up to ${some("used card")}`;
      case "step": return `Move up to ${tally(e.amount ?? 1, "tile")}`;
      case "moveHero": return `Go to ${this.tileName(e.tile)}`;
      case "commander": return `${e.set === "ready" ? "Refresh" : "Shake"} ${an(S)} commander`;
      case "commandPower": return `Use ${an(S)} commander's power`;
      case "champion": return e.champion === null ? "Remove champions" : `${e.champion === "random" ? "A random champion" : byId(this.p.champions, e.champion).name} appears`;
      case "moveChampion": return `${byId(this.p.champions, e.champion).name} moves`;
      case "at": return this.what(e.effects[0], ctx);
      default: return "";
    }
  }
  private lineNote(l: LineState) { return [`${l.ready} ready`, l.shaken && `${l.shaken} shaken`, l.barricade && tally(l.barricade, "barricade"), l.tactic && tally(l.tactic, "tactic token"), l.fire && "on fire"].filter(Boolean).join(", "); }
  private flankNote(id: string) {
    const n = (side: Side) => LINES.reduce((k, l) => k + units(this.line({ tile: id, side, line: l })), 0);
    return `${this.side("alliance")} ${tally(n("alliance"), "unit")}, ${this.side("enemy")} ${tally(n("enemy"), "unit")}${id === this.s.activeFlank ? ". Active flank" : ""}`;
  }
  private heroNote(h: Hero) { return `${this.tileName(h.tile)}, ${h.stress} of ${this.s.rules.maxStress} stress${h.equipment.length ? `, ${tally(h.equipment.length, "equipment card")}` : ""}`; }

  /** The enemy decides for its own cards, and for the parts of event cards that favor it. */
  private enemyDecides(e: Effect, ctx: Ctx): boolean {
    if (e.do === "choose" && e.by) return e.by === "enemy";
    if (ctx.by !== "event") return ctx.by === "enemy";
    if (e.do === "at") return e.effects.length > 0 && this.enemyDecides(e.effects[0], ctx);
    if (e.do === "stress") return typeof e.amount !== "number" || e.amount > 0;
    if (e.do === "champion" || e.do === "moveChampion") return true;
    if (e.do === "commandPower") return e.side === "enemy";
    if (!("side" in e) || e.do === "fightRule") return false;
    // Whoever makes a fire places it, and an event's fires are the enemy's, whichever side burns.
    const more = !("amount" in e) || typeof e.amount !== "number" || e.amount > 0;
    if (e.do === "token" && e.token === "fire" && more) return true;
    const helps = e.do === "addUnits" || e.do === "refreshUnits" || (e.do === "commander" && e.set === "ready") || (e.do === "token" && (e.token === "fire") !== more);
    return helps === (e.side === "enemy");
  }
  private blockName(b: number) { return lines.blocks(this.s.rules) === 2 ? ["left half", "right half"][b] : `part ${b + 1}`; }
  /** Whether an amount depends on the line, so it can't be worked out before the line is known. */
  private varies(n: Amount) { const k = typeof n === "object" && "of" in n ? n.of : n; return k === "shortfall" || k === "shaken"; }
  private amount(n: Amount, ctx: Ctx, t?: HitTarget): number {
    if (typeof n === "number") return n;
    const s = this.s;
    if (typeof n === "object") return "flag" in n ? s.flags[n.flag] ?? 0 : this.amount(n.of, ctx, t) * (n.times ?? 1) + (n.plus ?? 0);
    const here = ctx.tile ?? s.activeFlank;
    switch (n) {
      case "strengthDifference": return ctx.fight?.difference ?? 0;
      case "attackers": return ctx.fight ? units(this.line({ tile: here, side: ctx.fight.side, line: ctx.fight.line })) : 0;
      case "heroes": return s.heroes.length;
      case "heroesHere": return this.heroesOn(here).length;
      case "stress": return this.hero(ctx.hero ?? currentHero(s).id).stress;
      case "hits": return s.memo?.hits ?? 0;
      case "absorbed": return ctx.n ?? 0;
      case "shaken": return t && (LINES as readonly string[]).includes(t.line) ? this.line(t).shaken : 0;
      case "shortfall": return t && (LINES as readonly string[]).includes(t.line) ? Math.max(0, units(this.line({ ...t, side: t.side === "enemy" ? "alliance" : "enemy" })) - units(this.line(t))) : 0;
    }
  }
  private gain(h: Hero, card: string) {
    h.equipment.push({ uid: `c${this.s.secret.nextUid++}`, card });
    const def = cardDef(this.p, card);
    this.show({ kind: "card", deck: "equipment", title: def.name, text: def.text, sub: `Gained by ${h.name}` }, `${h.name} gains ${def.name}.`);
  }
  private who(w: Who, ctx: Ctx): Hero[] {
    if (w === "all") return this.s.heroes;
    if (w === "here") return this.heroesOn(ctx.tile ?? this.hero(ctx.hero ?? currentHero(this.s).id).tile);
    return [this.hero(ctx.hero ?? currentHero(this.s).id)];
  }
}

type LineEffect = Extract<Effect, { line: LineRef; side: Side; where: Where }>;
/** Steps the engine queues for itself. */
type Internal =
  | { do: "walk"; tile: string; stress: number }
  | { do: "objective"; id: string }
  | { do: "bring"; hero: string; tile: string }
  | { do: "discardExtra"; uid: string; effects: Effect[]; more: number }
  | { do: "takeHonor"; card: string; more: number }
  | { do: "aim"; line: Line }
  | { do: "oneDie"; from: Face; to: Face }
  | { do: "arrange"; left: string[]; done: string[] }
  | { do: "enginesLeft"; tiles: string[] };
const inner = (x: Internal, ctx: Ctx): Task => ({ t: "effect", effect: x as unknown as Effect, ctx });

const sentence = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);
const an = (name: string) => `${/^[aeiou]/i.test(name) ? "an" : "a"} ${name}`;
/** For questions that are asked again until an amount runs out. */
const more = (n: number) => (n > 1 ? ` You can do this up to ${n} times.` : "");
/** Whether an effect would change this line. */
function affects(e: LineEffect, r: GameState["rules"], l: LineState): boolean {
  const less = "amount" in e && typeof e.amount === "number" && e.amount < 0;
  switch (e.do) {
    case "hit": case "roll": case "removeUnits": return units(l) > 0;
    case "addUnits": return units(l) < capacity(r, l);
    case "refreshUnits": case "ignoreShaken": return l.shaken > 0;
    case "shakeUnits": return l.ready > 0 && lines.canShake(r, l) > 0;
    case "token": return less ? l[e.token] > 0 : e.token === "fire" ? capacity(r, l) > 0 : e.token === "tactic" ? units(l) > 0 : units(l) > l.barricade;
  }
}
/** The most of an effect one line can take. */
function roomFor(e: LineEffect, r: GameState["rules"], l: LineState, n: number): number {
  switch (e.do) {
    case "hit": return l.barricade + l.ready * 2 + l.shaken;
    case "removeUnits": return units(l);
    case "addUnits": return capacity(r, l) - units(l);
    case "refreshUnits": return l.shaken;
    case "shakeUnits": return lines.canShake(r, l);
    case "token": return n < 0 ? l[e.token] : e.token === "fire" ? lines.freeBlocks(r, l).length : e.token === "barricade" ? units(l) - l.barricade : Infinity;
    default: return Infinity;
  }
}

class RuleError5000 extends Error { constructor() { super("This content pack loops forever; check its effects and triggers."); } }
