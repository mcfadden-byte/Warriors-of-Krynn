// The rules engine: reduce(pack, state, action) => new state. No network, no DOM, no hidden globals.
// Work waits on `state.stack`. run() pops tasks until the stack is empty or a player must answer a prompt.
import { LINES, SIDES } from "./types";
import type { Prompt, Action, Amount, Beat, Option, CardInst, Ctx, Effect, GameState, Hero, HitTarget, Line, LineRef, LineState, Pack, PublicState, Result, RuleSet, ScenarioDef, Side, Task, TileState, UnitSetup, Where, Who } from "./types";
import { pick, shuffle, type Rng } from "./rng";
import * as lines from "./lines";
import { ENEMY, FACE_NAME, LINE_NAME, MAX_KEY_MOMENT, cap, tally, championPool, championsOf, classAt, classOf, startTiles, adjacent, attackerOf, battleStrength, byId, canRespite, capacity, cardDef, currentHero, leaveStress, need, playable, reachable, reduced, respiteTotal, rulesFor, scenarioOf, test, tileDef, tileOf, unitDeck, units } from "./rules";

export interface HeroSetup { id: string; name: string; classId: string }

export function createGame(pack: Pack, scenarioId: string, heroes: HeroSetup[], seed: Rng): GameState {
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

  const state: GameState = {
    scenario: sc.id, rules,
    heroes: heroes.map((h) => ({
      ...h, tile: starts[0], stress: 0, discard: [], equipment: [], usedPowers: [],
      hand: classAt(pack, sc.tier, h.classId).hand.map((card) => ({ uid: `c${nextUid++}`, card })),
    })),
    tiles: initialTiles(sc, rules),
    activeFlank: sc.activeFlank, keyMoment: 0, flags: {}, fired: [], round: 1,
    turn: { index: 0, phase: "event", actions: 0, encounterUsed: false, event: null },
    battle: null, roll: null, prompt: null, log: [sc.name], over: null,
    stack: [...Array.from({ length: rules.startingTactics }, (): Task => ({ t: "effect", effect: { do: "token", token: "tactic", side: "alliance", line: "choose", amount: 1, where: "choose" }, ctx: { hero: heroes[0].id } })), ...choose.map((h): Task => ({ t: "start", hero: h.id })).reverse()], // last is first
    secret: {
      rng, nextUid,
      events: shuffle(rng, sc.events.flatMap((e) => Array<string>(e.count).fill(e.event))), eventDiscard: [],
      equipment: shuffle(rng, pack.equipment.map((c) => c.id)),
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
    id: t.id, stop: !!t.stop, wilderness: !!t.wilderness, champions: [...championsOf(t)], warEngine: t.warEngine ?? null, done: [], controlled: null,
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
  const known = ({ secret: k }: GameState) => JSON.stringify([k.rng, k.events.length, k.equipment.length, k.units]);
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
    ...hero, tile: startTiles(sc)[0], stress: 0, discard: [], equipment: [], usedPowers: [],
    hand: classAt(pack, sc.tier, hero.classId).hand.map((card) => ({ uid: `c${s.secret.nextUid++}`, card })),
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
  private show(beat: Beat, text: string) { this.write(text); this.beat(beat); }
  private showDice(text: string, note?: string) {
    const r = this.s.roll!;
    this.show({ kind: "dice", label: r.label, faces: [...r.faces], bonus: r.bonus, ...(r.use.kind === "conflict" ? { needs: r.use.difficulty } : {}), ...(note ? { note } : {}) }, text);
  }
  /** Queues tasks to run next, in the order given. */
  private push(...tasks: Task[]) { this.s.stack.push(...tasks.reverse()); }
  private effects(effects: Effect[], ctx: Ctx): Task[] { return effects.map((effect) => ({ t: "effect", effect, ctx })); }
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
  private discardMatching(h: Hero, uids: string[], ability: string) {
    need(new Set(uids).size === uids.length, "A card was chosen twice.");
    for (const uid of uids) {
      const c = this.take(h.hand, uid);
      need(cardDef(this.p, c.card).ability === ability, `Only ${ability.toUpperCase()} cards can be discarded here.`);
      h.discard.push(c);
    }
  }

  // ---------- Player input ----------
  act(heroId: string, a: Action) {
    const s = this.s;
    need(!s.over, "The scenario is over.");
    if (heroId === ENEMY) {
      need(s.prompt?.kind === "choose" && s.prompt.heroes.includes(ENEMY), "The enemy has nothing to decide right now.");
      return this.pickOption(s.prompt, a);
    }
    const h = this.hero(heroId);
    if (s.prompt) return this.answer(h, a);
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
        h.tile = a.to;
        this.log(`${h.name} moves to ${this.tileName(a.to)}.`);
        if (stress) this.push({ t: "stress", hero: h.id, n: stress });
        return;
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
          use: { kind: "conflict", hero: h.id, difficulty: reduced(this.p, h, target.ability, target.difficulty), tile: h.tile, ...(objective ? { objective: objective.id } : { champion: target.id }) },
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

  private spend(n: number) {
    need(this.s.turn.actions >= n, "Not enough actions left.");
    this.s.turn.actions -= n;
  }

  private objective(h: Hero, id: string, kind: "conflict" | "examine") {
    const o = byId(tileDef(this.p, this.s, h.tile).objectives ?? [], id);
    need(o.kind === kind, "That objective is resolved another way.");
    need(o.repeatable || !tileOf(this.s, h.tile).done.includes(id), "That objective is already done.");
    need(!o.requires || test(this.s, o.requires, h.tile), "That objective isn't available yet.");
    return o;
  }

  /** Encounters succeed automatically once their action cost is paid. */
  private encounter(h: Hero, tile: TileState, a: Extract<Action, { type: "encounter" }>) {
    need(!this.s.turn.encounterUsed, "Only one encounter per turn.");
    need(!tile.champions.length, "A champion is blocking this tile.");
    const ctx: Ctx = { hero: h.id, tile: h.tile };
    const pay = (ability: Parameters<typeof reduced>[2], cost: number) => {
      this.spend(reduced(this.p, h, ability, cost, a.cards.length));
      this.discardMatching(h, a.cards, ability);
      this.s.turn.encounterUsed = true;
    };
    if (a.target === "power") {
      const w = tileDef(this.p, this.s, h.tile).power;
      need(w, "This tile has no power.");
      pay(w.ability, w.cost);
      this.show({ kind: "card", deck: "tile", title: w.name, text: w.text, sub: `${h.name} at ${this.tileName(h.tile)}`, ability: w.ability }, `${h.name} uses ${w.name}.`);
      this.push(...this.effects(w.effects, ctx));
    } else if (a.target === "commander") {
      const c = tile.commanders.find((x) => x.id === a.id);
      const def = c && byId(this.p.commanders, c.id);
      need(c && def?.side === "alliance" && def.refresh && !c.ready, "There is no shaken allied commander to refresh.");
      pay(def.refresh.ability, def.refresh.cost);
      c.ready = true;
      this.show({ kind: "card", deck: "commander", title: def.name, text: "Ready to fight again.", sub: `Rallied by ${h.name}`, side: "alliance" }, `${h.name} rallies ${def.name}.`);
    } else {
      const o = this.objective(h, a.id ?? "", "examine");
      pay(o.ability, o.difficulty);
      if (!o.repeatable) tile.done.push(o.id);
      this.show({ kind: "card", deck: "tile", title: o.name, text: o.text, sub: `Completed by ${h.name}`, ability: o.ability }, `${h.name} completes ${o.name}.`);
      this.push(...this.effects(o.effects, ctx));
    }
  }

  private playCard(h: Hero, uid: string, timings: string[]) {
    const fromHand = h.hand.some((c) => c.uid === uid);
    const c = this.take(fromHand ? h.hand : h.equipment, uid);
    const def = cardDef(this.p, c.card);
    need(timings.includes(def.timing), `${def.name} can't be played right now.`);
    if (def.timing === "action") this.spend(1);
    if (fromHand) h.discard.push(c); // equipment is used up
    this.show({ kind: "card", deck: fromHand ? "ability" : "equipment", title: def.name, text: def.text, sub: `Played by ${h.name}`, ...(def.ability ? { ability: def.ability } : {}) }, `${h.name} plays ${def.name}.`);
    this.push(...this.effects(def.effects, { hero: h.id, tile: h.tile }));
  }

  private usePower(h: Hero, id: string, uid: string, timings: string[]) {
    const w = byId(classOf(this.p, this.s, h.classId).powers, id);
    need(!h.usedPowers.includes(id), `${w.name} has already been used this scenario.`);
    need(timings.includes(w.timing), `${w.name} can't be used right now.`);
    if (w.timing === "action") this.spend(1);
    this.discardMatching(h, [uid], w.ability);
    h.usedPowers.push(id);
    this.log(`${h.name} uses ${w.name}.`);
    this.push(...this.effects(w.effects, { hero: h.id, tile: h.tile }));
  }

  /** Takes one champion off a tile and returns what that causes. */
  private defeat(tile: TileState, id: string, ctx: Ctx): Task[] {
    const def = byId(this.p.champions, id);
    tile.champions.splice(tile.champions.indexOf(id), 1);
    this.s.defeated = (this.s.defeated ?? 0) + 1;
    this.log(`${def.name} is defeated.`);
    return this.effects(def.onDefeat ?? [], { ...ctx, tile: tile.id });
  }
  /** A tile named in an effect, where "here" is the acting hero's or war engine's tile. */
  private place(tile: string, ctx: Ctx): string { return tile === "here" ? ctx.tile ?? this.hero(ctx.hero ?? currentHero(this.s).id).tile : tile; }

  private drawEvent(h: Hero) {
    const { secret: k, turn } = this.s;
    if (!k.events.length) { k.events = shuffle(k.rng, k.eventDiscard); k.eventDiscard = []; }
    const id = k.events.pop()!;
    k.eventDiscard.push(id);
    const ev = byId(this.p.events, id);
    turn.event = id;
    this.show({ kind: "card", deck: "event", title: ev.name, text: ev.text, sub: ev.battle === "draw-again" ? "Then reveal another event" : ev.battle === "none" ? "No battle this turn" : ev.battle === "all-out" ? "Ends with an all-out battle" : "Ends with a skirmish" }, `Event: ${ev.name}.`);
    this.push(
      ...(ev.keyMoment ? this.effects([{ do: "keyMoment" }], { by: "event", hero: h.id }) : []),
      ...this.effects(ev.now, { by: "event", hero: h.id }),
      ev.battle === "draw-again" ? { t: "draw", hero: h.id } : { t: "phase", phase: "action" },
    );
  }

  private respite(h: Hero, stress: number, cards: string[]) {
    need(this.s.turn.phase === "respite", "Respite comes after your actions.");
    need(Number.isInteger(stress) && stress >= 0 && stress + cards.length <= respiteTotal(this.s), `This respite is worth ${respiteTotal(this.s)} in total.`);
    const healed = Math.min(h.stress, stress);
    h.stress -= healed;
    for (const uid of cards) h.hand.push(this.take(h.discard, uid));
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
        this.push({ t: "window", timing: q.timing, tile: q.tile }); // reopen after the effect: more responses may matter now
        if (a.type === "playCard") return this.playCard(h, a.uid, [q.timing]);
        if (a.type === "usePower") return this.usePower(h, a.power, a.uid, [q.timing]);
        break;
      }
      case "absorb": {
        need(a.type === "absorb" && Number.isInteger(a.n) && a.n >= 0 && a.n <= q.n, "Choose how many hits to absorb.");
        const left = q.n - a.n;
        s.prompt = null;
        if (left && rest.length) s.prompt = { ...q, n: left, heroes: rest };
        else if (left) this.push({ t: "hit", target: q.target, n: left, asked: true });
        if (a.n) {
          this.log(`${h.name} absorbs ${tally(a.n, "hit")}.`);
          // The stress may need its own prompt, so the remaining question waits underneath it.
          if (s.prompt) { this.push({ t: "hit", target: q.target, n: left }); s.prompt = null; }
          this.push({ t: "stress", hero: h.id, n: a.n });
        }
        return;
      }
      case "overflow": {
        need(a.type === "discard", "Choose a card to discard.");
        if (h.hand.some((c) => c.uid === a.uid)) h.discard.push(this.take(h.hand, a.uid));
        else this.take(h.equipment, a.uid);
        s.prompt = null;
        this.log(`${h.name} discards a card to cope with stress.`);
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
          return this.showDice(`${h.name} ignores ${dice.length} dice: ${s.roll.faces.map((f) => FACE_NAME[f]).join(", ") || "None left"}.`, `${h.name} ignores ${dice.length}`);
        }
        for (const i of dice) s.roll.faces[i] = pick(s.secret.rng, s.rules.battleDie);
        s.prompt = null;
        this.showDice(`${h.name} rerolls ${dice.length} dice: ${s.roll.faces.map((f) => FACE_NAME[f]).join(", ")}.`, `${h.name} rerolls ${dice.length}`);
        return;
      }
      case "returnCards": {
        need(a.type === "pickCards" && a.cards.length <= q.max, `Choose up to ${q.max} cards.`);
        for (const uid of a.cards) h.hand.push(this.take(h.discard, uid));
        s.prompt = null;
        return;
      }
      case "choose": {
        return this.pickOption(q, a);
      }
    }
    need(false, "That doesn't answer the current question.");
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
      const i = triggers.findIndex((t, n) => !s.fired.includes(n) && test(s, t.when, currentHero(s).tile));
      if (i < 0) break;
      s.fired.push(i);
      this.push(...this.effects(triggers[i].effects, { by: "event", hero: currentHero(s).id }));
    }
    if (s.over) { s.stack = []; s.prompt = null; }
  }

  private exec(t: Task) {
    const s = this.s;
    switch (t.t) {
      case "effect": return this.effect(t.effect, t.ctx);
      case "gain": return this.gain(this.hero(t.hero), t.card);
      case "draw": return this.drawEvent(this.hero(t.hero));
      case "start": return this.ask(t.hero, `Where does ${this.hero(t.hero).name} start?`, startTiles(scenarioOf(this.p, s)).map((tile) => ({ label: this.tileName(tile), tile, tasks: [{ t: "effect", effect: { do: "moveHero", who: "self", tile }, ctx: { hero: t.hero } }] })));
      case "engine": {
        const tile = tileOf(s, t.tile), def = tile.warEngine && byId(this.p.warEngines ?? [], tile.warEngine);
        if (!def) return;
        if (!tile.champions.length) return this.log(`${def.name} has no champion at ${this.tileName(t.tile)}, so it does nothing.`);
        this.show({ kind: "card", deck: "engine", title: def.name, text: def.text, sub: `At ${this.tileName(t.tile)}`, side: "enemy" }, `${def.name}: ${def.text}`);
        return this.push(...this.effects(def.crewed, { by: "enemy", tile: t.tile }));
      }
      case "burn": {
        const lost = lines.burn(s.rules, this.line(t.target), t.block);
        return this.log(`${this.lineName(t.target)}: ${cap(this.blockName(t.block))} on fire${lost ? `, ${lost} removed` : ""}.`);
      }
      case "stress": return this.stress(this.hero(t.hero), t.n);
      case "hit": return this.hit(t);
      case "roll": {
        const n = Math.min(t.n, 30);
        s.roll = { faces: Array.from({ length: n }, () => pick(s.secret.rng, s.rules.battleDie)), bonus: 0, label: t.label, use: t.use, open: true };
        this.showDice(`${t.label}: ${s.roll.faces.map((f) => FACE_NAME[f]).join(", ")}.`);
        return this.push({ t: "window", timing: "afterDice", tile: t.tile }, { t: "rollDone" });
      }
      case "rollDone": return this.rollDone();
      case "window": {
        const heroes = this.heroesOn(t.tile).filter((h) => { const o = playable(this.p, s, h, t.timing); return o.cards.length || o.powers.length; }).map((h) => h.id);
        if (heroes.length) s.prompt = { kind: "response", timing: t.timing, tile: t.tile, heroes };
        return;
      }
      case "battle": return this.battle();
      case "commanders": {
        for (const c of tileOf(s, s.activeFlank).commanders) {
          const def = byId(this.p.commanders, c.id);
          if (def.side !== t.side || !c.ready) continue;
          this.push({ t: "commander", id: c.id });
        }
        return;
      }
      case "commander": {
        // Checked again here, because an earlier commander may have shaken this one.
        const c = tileOf(s, s.activeFlank).commanders.find((x) => x.id === t.id), def = byId(this.p.commanders, t.id);
        if (!c?.ready) return;
        this.show({ kind: "card", deck: "commander", title: def.name, text: def.text, sub: `${this.side(def.side)} commander`, side: def.side }, `${def.name}: ${def.text}`);
        return this.push(...this.effects(def.effects, { ...(def.side === "enemy" ? { by: "enemy" as const } : {}), tile: s.activeFlank }));
      }
      case "fight": return this.fight(t.line);
      case "control": return this.control();
      case "advance": return this.advance(t);
      case "spread": return this.spread(t);
      case "march": return this.march(t);
      case "phase":
        s.turn.phase = t.phase;
        if (t.phase === "action") s.turn.actions += s.rules.actionsPerTurn;
        return;
      case "endTurn": {
        const index = (s.turn.index + 1) % s.heroes.length;
        if (index === 0) s.round++;
        s.battle = null;
        s.roll = null;
        s.turn = { index, phase: "event", actions: 0, encounterUsed: false, event: null };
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
    if (!h.hand.length && !h.equipment.length) return this.end("loss", `${h.name} is overwhelmed by stress.`);
    this.s.prompt = { kind: "overflow", heroes: [h.id], n: over };
  }

  /** Barricades fall first, then ready units are shaken, then shaken units are removed. */
  private hit(t: Extract<Task, { t: "hit" }>) {
    if (!this.inPlay(t.target.tile)) return;
    const l = this.line(t.target);
    const n = Math.min(t.n, l.barricade + l.ready * 2 + l.shaken);
    if (n <= 0) return;
    const absorbers = t.target.tile === this.s.activeFlank && this.s.rules.heroesAbsorb !== false ? this.heroesOn(t.target.tile) : [];
    if (t.target.side === "alliance" && !t.asked && absorbers.length) {
      this.s.prompt = { kind: "absorb", target: t.target, n, heroes: absorbers.map((h) => h.id) };
      return;
    }
    const { fell, shaken, removed } = lines.takeHits(this.s.rules, l, n);
    this.log(`${this.side(t.target.side)} ${LINE_NAME[t.target.line]} takes ${n}: ${[fell && `${tally(fell, "barricade")} lost`, shaken && `${shaken} shaken`, removed && `${removed} removed`].filter(Boolean).join(", ")}.`);
  }

  private rollDone() {
    const s = this.s, r = s.roll!;
    r.open = false;
    const count = (f: string) => r.faces.filter((x) => x === f).length;
    const hits = count("hit") + 2 * count("double") + r.bonus, woe = count("woe");
    const u = r.use;
    if (u.kind === "attack") {
      this.push(
        { t: "hit", target: u.target, n: hits },
        ...(u.attacker && woe ? [{ t: "hit", target: u.attacker, n: woe } as Task] : []),
      );
      return;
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
  private battle() {
    const s = this.s, kind = byId(this.p.events, s.turn.event!).battle;
    s.turn.phase = "battle";
    s.roll = null;
    if (kind === "none" || kind === "draw-again") return this.push({ t: "control" }, { t: "endTurn" });
    if (kind === "all-out") s.battle = { kind, lines: [...LINES], commanders: true, keep: [], card: null };
    else {
      const face = pick(s.secret.rng, s.rules.skirmishDie);
      s.battle = { kind, lines: [face.line], commanders: face.commander, keep: [], card: null };
    }
    this.show({ kind: "battle", tile: this.tileName(s.activeFlank), lines: s.battle.lines, commanders: s.battle.commanders, allOut: kind === "all-out" }, `${kind === "all-out" ? "All-out battle" : `Skirmish (${LINE_NAME[s.battle.lines[0]]}${s.battle.commanders ? " and commanders" : ""})`} at ${this.tileName(s.activeFlank)}.`);
    this.push(
      { t: "window", timing: "battleStart", tile: s.activeFlank },
      ...(s.battle.commanders ? (["enemy", "alliance"] as Side[]).map((side): Task => ({ t: "commanders", side })) : []),
      ...s.battle.lines.map((line): Task => ({ t: "fight", line })),
      { t: "control" }, { t: "endTurn" },
    );
  }

  private fight(line: Line) {
    const s = this.s, tile = tileOf(s, s.activeFlank);
    if (!tile.lines || tile.controlled) return;
    const side = attackerOf(s, tile, line);
    if (!side) return;
    const own = tile.lines, a = battleStrength(s, tile, "alliance", line), b = battleStrength(s, tile, "enemy", line), difference = Math.abs(a - b);
    if (s.rules.tacticTokens === "spent") for (const x of SIDES) if (!s.battle!.keep.includes(x)) own[x][line].tactic = 0;

    const deck = s.secret.units[side], used = s.secret.unitDiscard[side];
    if (!deck[line].length) { deck[line] = shuffle(s.secret.rng, used[line]); used[line] = []; }
    const id = deck[line].pop()!;
    used[line].push(id);
    const card = byId(this.p.unitCards, id);
    s.battle!.card = { id, difference };
    s.roll = null; // dice from the previous line are finished
    this.show({ kind: "card", deck: "unit", title: `${this.side(side)} ${LINE_NAME[line]} attack`, text: card.text, sub: `Strength: ${this.side("alliance")} ${a}, ${this.side("enemy")} ${b}`, side }, `${this.side(side)} ${LINE_NAME[line]} attacks, ${difference} stronger. ${card.text}`);
    this.push({ t: "window", timing: "unitCard", tile: tile.id }, ...this.effects(card.effects, { ...(side === "enemy" ? { by: "enemy" as const } : {}), tile: tile.id, fight: { side, line, difference } }));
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
      t.commanders = t.commanders.filter((c) => byId(this.p.commanders, c.id).side === side);

      const open = s.tiles.filter((x) => x.lines && !x.controlled).map((x) => x.id);
      if (!open.length) return this.finish();
      this.push({ t: "control" }); // other flanks may also have fallen
      this.push(...LINES.map((line): Task => ({ t: "spread", from: t.id, side, line })));
      // The commanders move together, and the battle follows them if this was the active flank.
      const active = s.activeFlank === t.id;
      if (!active && !t.commanders.length) return;
      const near = this.adjacent(t.id), dests = near.length ? near : open;
      const go = (to: string): Task => ({ t: "advance", from: t.id, to, side });
      if (dests.length === 1) this.push(go(dests[0]));
      else this.ask(this.victor(side), active ? `Which flank becomes active?${t.commanders.length ? " Your commanders go there too." : ""}` : "Where do your commanders go?", dests.map((to) => ({ label: this.tileName(to), tile: to, tasks: [go(to)] })));
      return;
    }
  }
  /** Who decides for the side that took a flank. */
  private victor(side: Side) { return side === "enemy" ? ENEMY : currentHero(this.s).id; }
  private adjacent(id: string) { return tileDef(this.p, this.s, id).battle!.neighbors.filter((x) => this.inPlay(x)); }

  private advance(t: Extract<Task, { t: "advance" }>) {
    const s = this.s, from = tileOf(s, t.from), to = tileOf(s, t.to);
    to.commanders.push(...from.commanders);
    from.commanders = [];
    if (s.activeFlank !== from.id) return this.log(`${this.side(t.side)} commanders move to ${this.tileName(t.to)}.`);
    s.activeFlank = to.id;
    this.log(`${this.tileName(t.to)} is now the active flank.`);
  }

  /** The victor may split a few units of each line between the adjacent flanks. The rest stay behind. */
  private spread(t: Extract<Task, { t: "spread" }>) {
    const s = this.s, most = Math.min(s.rules.advanceUnits ?? 2, units(tileOf(s, t.from).lines![t.side][t.line]));
    const room = this.adjacent(t.from).map((to) => { const l = this.line({ tile: to, side: t.side, line: t.line }); return { to, free: capacity(s.rules, l) - units(l) }; }).filter((x) => x.free > 0);
    if (!most || !room.length) return;
    let plans: { to: string; n: number }[][] = [[]];
    for (const { to, free } of room) plans = plans.flatMap((plan) => {
      const left = most - plan.reduce((n, m) => n + m.n, 0);
      return Array.from({ length: Math.min(left, free) + 1 }, (_, n) => (n ? [...plan, { to, n }] : plan));
    });
    const total = (plan: { n: number }[]) => plan.reduce((n, m) => n + m.n, 0);
    plans.sort((a, b) => total(b) - total(a) || a.length - b.length);
    this.ask(this.victor(t.side), `Move up to ${tally(most, `${LINE_NAME[t.line]} unit`)} from ${this.tileName(t.from)}`, plans.slice(0, 40).concat(plans.length > 40 ? [[]] : []).map((plan) => ({
      label: plan.length ? cap(plan.map((m) => `${m.n} to ${this.tileName(m.to)}`).join(", ")) : "Keep them here",
      tasks: plan.map((m): Task => ({ t: "march", from: t.from, side: t.side, line: t.line, ...m })),
    })));
  }
  private march(t: Extract<Task, { t: "march" }>) {
    const s = this.s, to = this.line({ tile: t.to, side: t.side, line: t.line });
    const { ready, shaken } = lines.take(s.rules, tileOf(s, t.from).lines![t.side][t.line], Math.min(t.n, capacity(s.rules, to) - units(to)));
    lines.addUnits(s.rules, to, ready);
    lines.addUnits(s.rules, to, shaken, "s");
    this.log(`${tally(ready + shaken, `${this.side(t.side)} ${LINE_NAME[t.line]} unit`)} ${ready + shaken === 1 ? "moves" : "move"} to ${this.tileName(t.to)}.`);
  }

  private finish() {
    const s = this.s;
    const o = (scenarioOf(this.p, s).outcomes ?? []).find((x) => test(s, x.when));
    if (o) return this.end(o.result, o.text);
    const n = (side: Side) => s.tiles.filter((t) => t.controlled === side).length;
    const d = n("alliance") - n("enemy");
    this.end(d > 0 ? "win" : d === 0 ? "hold" : "loss", "Every flank is decided.");
  }
  private end(result: Result, text: string) { this.s.over = { result, text }; this.log(`${{ win: "Victory", hold: "Hold", loss: "Defeat" }[result]}: ${text}`); }

  // ---------- Effects ----------
  private ask(hero: string, text: string, options: Option[]) {
    this.s.prompt = { kind: "choose", heroes: [hero], text, options };
  }

  private effect(e: Effect, ctx: Ctx): void {
    const s = this.s;
    const hero = ctx.hero ?? currentHero(s).id;
    const chooser = this.enemyDecides(e, ctx) ? ENEMY : hero;

    // "choose" becomes a question; the answer re-queues the same effect with the choice filled in.
    if ("where" in e && e.where === "all") {
      return this.push(...s.tiles.filter((t) => t.lines && !t.controlled).map((t): Task => ({ t: "effect", effect: { ...e, where: { tile: t.id } } as Effect, ctx })));
    }
    if ("where" in e && e.where === "choose") {
      const open = s.tiles.filter((t) => t.lines && !t.controlled);
      if (open.length) this.ask(chooser, "Choose a flank", open.map((t) => ({ label: this.tileName(t.id), tile: t.id, tasks: [{ t: "effect", effect: { ...e, where: { tile: t.id } } as Effect, ctx }] })));
      return;
    }
    if ("line" in e && e.line === "choose") {
      const id = this.where(e.where, ctx);
      const open = LINES.filter((l) => !id || affects(e, s.rules, this.line({ tile: id, side: e.side, line: l })));
      if (!open.length) return this.log("No line can be affected.");
      return this.ask(chooser, `${EFFECT_NAMES[e.do]}: Choose a line (${this.side(e.side)}${id ? `, ${this.tileName(id)}` : ""})`, open.map((line) => ({ label: LINE_NAME[line], tasks: [{ t: "effect", effect: { ...e, line } as Effect, ctx }] })));
    }
    if ("line" in e && e.line === "all") return this.push(...LINES.map((line): Task => ({ t: "effect", effect: { ...e, line } as Effect, ctx })));
    if ("who" in e && e.who === "choose") {
      return this.ask(chooser, "Choose a hero", s.heroes.map((h) => ({ label: h.name, tasks: [{ t: "effect", effect: { ...e, who: "self" } as Effect, ctx: { ...ctx, hero: h.id } }] })));
    }

    if ("who" in e && e.who === "chooseHere") {
      const here = this.who("here", ctx).map((h) => ({ label: h.name, tasks: [{ t: "effect", effect: { ...e, who: "self" } as Effect, ctx: { ...ctx, hero: h.id } } as Task] }));
      return here.length > 1 ? this.ask(chooser, "Choose a hero on this tile", here) : this.push(...here.flatMap((o) => o.tasks));
    }

    switch (e.do) {
      case "hit": return this.withLine(e, ctx, (target) => this.push({ t: "hit", target, n: this.amount(e.amount, ctx) }));
      case "roll": return this.withLine(e, ctx, (target) => {
        const n = this.amount(e.dice, ctx), f = ctx.fight;
        // During a fight, woe hits the attacking line. Rolls from other sources have no line for it to hit.
        if (n) this.push({ t: "roll", n, label: `Attack on ${this.side(e.side)} ${LINE_NAME[target.line]}`, tile: target.tile, use: { kind: "attack", target, attacker: f ? { tile: ctx.tile!, side: f.side, line: f.line } : null } });
      });
      case "addUnits": return this.withLine(e, ctx, (t) => this.log(`${this.lineName(t)}: ${lines.addUnits(s.rules, this.line(t), e.amount)} added.`));
      case "refreshUnits": return this.withLine(e, ctx, (t) => this.log(`${this.lineName(t)}: ${lines.refresh(s.rules, this.line(t), e.amount)} refreshed.`));
      case "shakeUnits": return this.withLine(e, ctx, (t) => this.log(`${this.lineName(t)}: ${lines.shake(s.rules, this.line(t), e.amount)} shaken.`));
      case "removeUnits": return this.withLine(e, ctx, (t) => this.log(`${this.lineName(t)}: ${lines.remove(s.rules, this.line(t), e.amount)} removed.`));
      case "ignoreShaken": return this.withLine(e, ctx, (t) => {
        if (!s.battle) return;
        (s.battle.ignoreShaken ??= []).push(t);
        this.log(`Shaken ${this.side(t.side)} ${LINE_NAME[t.line]} units don't count this battle.`);
      });
      case "token": return this.withLine(e, ctx, (t) => {
        const l = this.line(t), signed = (n: number) => `${n > 0 ? "+" : ""}${n}`;
        if (e.token === "tactic") {
          const had = l.tactic;
          l.tactic = units(l) ? Math.max(0, had + e.amount) : 0;
          return this.log(`${this.lineName(t)}: ${signed(l.tactic - had)} tactic ${Math.abs(l.tactic - had) === 1 ? "token" : "tokens"}.`);
        }
        if (e.token === "barricade") return this.log(`${this.lineName(t)}: ${signed(lines.barricade(s.rules, l, e.amount))} ${Math.abs(e.amount) === 1 ? "barricade" : "barricades"}.`);
        if (e.amount < 0) { for (let i = e.amount; i < 0; i++) lines.douse(s.rules, l); return this.log(`${this.lineName(t)}: Fire put out.`); }
        // Each fire burns half a line, and someone picks which half.
        const free = lines.freeBlocks(s.rules, l);
        if (!free.length) return;
        if (e.amount > 1) this.push({ t: "effect", effect: { ...e, line: t.line, where: { tile: t.tile }, amount: e.amount - 1 }, ctx });
        const task = (block: number): Task => ({ t: "burn", target: t, block });
        if (free.length === 1) return this.push(task(free[0].block));
        this.ask(chooser, `Where does the fire go? (${this.lineName(t)})`, free.map((b) => ({ label: `The ${this.blockName(b.block)}: ${b.units} unit${b.units === 1 ? "" : "s"} there`, tasks: [task(b.block)] })));
      });
      case "commander": {
        const id = this.where(e.where, ctx);
        if (id) for (const c of tileOf(s, id).commanders) {
          const def = byId(this.p.commanders, c.id);
          if (def.side === e.side && c.ready !== (e.set === "ready")) { c.ready = !c.ready; this.log(`${def.name} is ${e.set}.`); }
        }
        return;
      }
      case "stress": return this.push(...this.who(e.who, ctx).map((h): Task => ({ t: "stress", hero: h.id, n: e.amount })));
      case "returnCards": {
        const [h, ...rest] = this.who(e.who, ctx);
        if (!h) return;
        this.push(...rest.map((x): Task => ({ t: "effect", effect: { ...e, who: "self" }, ctx: { ...ctx, hero: x.id } })));
        if (h.discard.length) s.prompt = { kind: "returnCards", heroes: [h.id], max: e.amount };
        return;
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
        this.push(...rest.map((x): Task => ({ t: "effect", effect: { ...e, who: "self" }, ctx: { ...ctx, hero: x.id } })));
        const drawn = s.secret.equipment.splice(-e.from);
        if (!drawn.length) return this.log("The equipment deck is empty.");
        return this.ask(h.id, "Keep one; the others are discarded", drawn.map((card) => ({ label: `${cardDef(this.p, card).name}: ${cardDef(this.p, card).text}`, tasks: [{ t: "gain", hero: h.id, card }] })));
      }
      case "moveSilently": s.turn.silent = true; return;
      case "defeatChampion": {
        const tile = tileOf(s, ctx.tile ?? this.hero(hero).tile);
        if (!tile.champions.length) return this.log("There is no champion here.");
        if (tile.champions.length > 1 && !e.champion) return this.ask(hero, "Defeat which champion?", tile.champions.map((id) => ({ label: byId(this.p.champions, id).name, tasks: [{ t: "effect", effect: { do: "defeatChampion", champion: id }, ctx }] })));
        return this.push(...this.defeat(tile, e.champion ?? tile.champions[0], ctx));
      }
      case "gainActions": s.turn.actions = Math.max(0, s.turn.actions + e.amount); return;
      case "moveHero": for (const h of this.who(e.who, ctx)) { h.tile = e.tile; this.log(`${h.name} moves to ${this.tileName(e.tile)}.`); } return;
      case "step": {
        const [h, ...rest] = this.who(e.who, ctx);
        if (!h) return;
        this.push(...rest.map((x): Task => ({ t: "effect", effect: { do: "step", who: "self" }, ctx: { ...ctx, hero: x.id } })));
        const stress = leaveStress(this.p, s, h.tile);
        return this.ask(h.id, `Move one tile${stress ? ` (${stress} stress to leave the champion)` : ""}`, adjacent(this.p, s, h.tile).map((tile) => ({
          label: this.tileName(tile), tile,
          tasks: [
            { t: "effect", effect: { do: "moveHero", who: "self", tile }, ctx: { ...ctx, hero: h.id } },
            ...(stress ? [{ t: "stress", hero: h.id, n: stress } as Task] : []),
          ],
        })));
      }
      case "addDice":
        if (s.roll?.open) { for (let i = 0; i < e.amount; i++) s.roll.faces.push(pick(s.secret.rng, s.rules.battleDie)); this.showDice(`Dice are now: ${s.roll.faces.map((f) => FACE_NAME[f]).join(", ")}.`, `${e.amount} more`); }
        return;
      case "rerollDice": if (s.roll?.open) s.prompt = { kind: "dice", heroes: [chooser], max: e.amount }; return;
      case "ignoreDice": if (s.roll?.open) s.prompt = { kind: "dice", heroes: [chooser], max: e.amount, ignore: true }; return;
      case "addHits": if (s.roll?.open) {
          const n = e.amount === "halfStress" ? Math.ceil(this.hero(hero).stress / 2) : e.amount;
          s.roll.bonus += n;
          this.showDice(`+${n} hits.`, `+${n} hits`);
        }
        return;
      case "activeFlank":
        if (this.inPlay(e.tile)) { s.activeFlank = e.tile; this.log(`${this.tileName(e.tile)} is now the active flank.`); }
        return;
      case "champion":
      {
        const at = this.place(e.tile, ctx), t = tileOf(s, at), pool = championPool(this.p, scenarioOf(this.p, s));
        if (e.champion === null) { t.champions = []; return this.log(`No champions remain at ${this.tileName(at)}.`); }
        if (e.champion !== "random" || pool.length) {
          const c = e.champion === "random" ? pick(s.secret.rng, pool) : byId(this.p.champions, e.champion);
          t.champions.push(c.id);
          this.show({ kind: "card", deck: "champion", title: c.name, text: `Appears at ${this.tileName(at)}. ${c.ability.toUpperCase()} conflict, difficulty ${c.difficulty}.`, side: "enemy" }, `${c.name} appears at ${this.tileName(at)}.`);
        }
        return;
      }
      case "warEngine": tileOf(s, e.tile).warEngine = e.engine; return this.log(e.engine ? `${byId(this.p.warEngines ?? [], e.engine).name} is now at ${this.tileName(e.tile)}.` : `The war engine at ${this.tileName(e.tile)} is gone.`);
      case "warEngines": return this.push(...s.tiles.filter((t) => t.warEngine).map((t): Task => ({ t: "engine", tile: t.id })));
      case "stopToken": { const t = tileOf(s, e.tile); t.stop = e.on; if (e.on) t.wilderness = false; return; }
      case "wilderness": { const t = tileOf(s, e.tile); t.wilderness = e.on; if (e.on) t.stop = false; return; }
      case "keepTactics": if (s.battle) { s.battle.keep.push(e.side); this.log(`${this.side(e.side)} tactic tokens are kept this battle.`); } return;
      case "special": {
        const x = (scenarioOf(this.p, s).special ?? []).find((k) => k.id === e.id);
        if (!x) return this.log("This has no effect in this scenario.");
        this.log(x.text);
        return this.push(...this.effects(x.effects, ctx));
      }
      case "flag": s.flags[e.flag] = (e.set ?? s.flags[e.flag] ?? 0) + (e.add ?? 0); return;
      case "addEvent": s.secret.events.push(e.event); shuffle(s.secret.rng, s.secret.events); return;
      case "keyMoment": {
        if (s.keyMoment >= MAX_KEY_MOMENT) return;
        const k = scenarioOf(this.p, s).keyMoments[s.keyMoment++]; // a scenario may leave later moments empty
        const text = k?.text ?? "Nothing happens in this scenario.";
        this.show({ kind: "keyMoment", value: s.keyMoment, text }, `Key moment ${s.keyMoment}: ${text}`);
        return this.push(...this.effects(k?.effects ?? [], ctx));
      }
      case "choose": return this.ask(chooser, e.prompt, e.options.map((o) => ({ label: o.label, tasks: this.effects(o.effects, ctx) })));
      case "if": return this.push(...this.effects(test(s, e.when, ctx.hero ? this.hero(ctx.hero).tile : ctx.tile) ? e.then : e.else ?? [], ctx));
      case "log": return this.log(e.text);
      case "end": return e.result ? this.end(e.result, e.text ?? "") : this.finish();
    }
  }

  /** The enemy decides for its own cards, and for the parts of event cards that favor it. */
  private enemyDecides(e: Effect, ctx: Ctx): boolean {
    if (e.do === "choose" && e.by) return e.by === "enemy";
    if (ctx.by !== "event") return ctx.by === "enemy";
    if (e.do === "stress") return e.amount > 0;
    if (!("side" in e)) return false;
    // Whoever makes a fire places it, and an event's fires are the enemy's, whichever side burns.
    if (e.do === "token" && e.token === "fire" && e.amount > 0) return true;
    const helps = e.do === "addUnits" || e.do === "refreshUnits" || (e.do === "token" && (e.token === "fire") !== (e.amount > 0));
    return helps === (e.side === "enemy");
  }
  private blockName(b: number) { return lines.blocks(this.s.rules) === 2 ? ["left half", "right half"][b] : `part ${b + 1}`; }
  private amount(n: Amount, ctx: Ctx): number { return n === "strengthDifference" ? ctx.fight?.difference ?? 0 : n; }
  private where(w: Where, ctx: Ctx): string | null {
    const id = typeof w === "object" ? w.tile : w === "active" ? this.s.activeFlank : ctx.tile ?? (ctx.hero ? this.hero(ctx.hero).tile : this.s.activeFlank);
    return this.inPlay(id) ? id : null;
  }
  private withLine(e: { where: Where; line: LineRef; side: Side }, ctx: Ctx, f: (t: HitTarget) => void) {
    const tile = this.where(e.where, ctx);
    if (tile) f({ tile, side: e.side, line: e.line as Line });
    else this.log("There are no units here to affect.");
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

const EFFECT_NAMES: Partial<Record<Effect["do"], string>> = {
  hit: "Hit", roll: "Attack", addUnits: "Add units", refreshUnits: "Refresh units", shakeUnits: "Shake units", removeUnits: "Remove units", ignoreShaken: "Ignore shaken units", token: "Place token",
};
/** Whether an effect would change this line, so players are only offered useful choices. */
function affects(e: Effect, r: GameState["rules"], l: LineState): boolean {
  switch (e.do) {
    case "hit": case "roll": return units(l) > 0;
    case "addUnits": return units(l) < capacity(r, l);
    case "removeUnits": return units(l) > 0;
    case "refreshUnits": case "ignoreShaken": return l.shaken > 0;
    case "shakeUnits": return l.ready > l.barricade;
    case "token": return e.token === "fire" && e.amount > 0 ? capacity(r, l) > 0 : e.amount < 0 ? l[e.token] > 0 : e.token === "tactic" ? units(l) > 0 : e.token === "barricade" ? units(l) > l.barricade : true;
    default: return true;
  }
}

class RuleError5000 extends Error { constructor() { super("This content pack loops forever; check its effects and triggers."); } }
