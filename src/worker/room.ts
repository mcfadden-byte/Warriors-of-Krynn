// One Room per game. It owns the only authoritative state: clients send intentions, and the engine decides.
import { DurableObject } from "cloudflare:workers";
import { builtIn, oldDemo, withCards } from "../engine/library";
import { withSideNames } from "../engine/localize";
import { addHero, createGame, publicView, reduce } from "../engine/engine";
import { ENEMY, RuleError, byId, currentHero, need, rulesFor } from "../engine/rules";
import type { Rng } from "../engine/rng";
import { ABILITIES, type GameState, type Pack } from "../engine/types";
import { upgrade } from "../engine/migrate";
import { validatePack } from "../engine/validate";
import { MAX_HONOR, MAX_PACK_BYTES, type ClientMessage, type Lobby, type ServerMessage } from "../protocol";

export interface Env { ROOMS: DurableObjectNamespace<Room> }

interface Player { id: string; name: string; token: string }
interface Meta { campaign?: Lobby["campaign"]; settled?: boolean; enemy?: string | null; code: string; host: string; scenario: string; packVersion: number; seats: Lobby["seats"]; players: Player[]; nextId: number }
interface Attachment { player: string }

const IDLE_MS = 30 * 24 * 60 * 60 * 1000; // rooms unused for 30 days delete themselves
const MAX_PLAYERS = 12;
const clean = (v: unknown, fallback: string) => (typeof v === "string" && v.trim().slice(0, 24)) || fallback;

/** A second unnamed Fighter becomes "Fighter 2". */
function unusedName(base: string, taken: string[]): string {
  let name = base;
  for (let i = 2; taken.includes(name); i++) name = `${base} ${i}`;
  return name;
}

export class Room extends DurableObject<Env> {
  private meta?: Meta;
  private pack!: Pack;
  private game: GameState | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.meta = await ctx.storage.get<Meta>("meta");
      this.game = upgrade(await ctx.storage.get<GameState>("game")) ?? null;
      this.pack = upgrade(await ctx.storage.get<Pack>("pack")) ?? (this.meta ? oldDemo() : builtIn()); // older rooms didn't store the demo they used
      // Games saved before tiles could hold several champions.
      for (const t of (this.game?.tiles ?? []) as (GameState["tiles"][number] & { champion?: string | null })[]) t.champions ??= t.champion ? [t.champion] : [];
    });
  }

  async create(code: string): Promise<boolean> {
    if (this.meta) return false;
    this.meta = { code, host: "", scenario: this.pack.scenarios[0].id, packVersion: 1, seats: [], players: [], nextId: 1 };
    await this.ctx.storage.put("pack", this.pack); // keep this copy, so a later deployment can't change the cards under a running game
    await this.save();
    return true;
  }

  async fetch(): Promise<Response> {
    if (!this.meta) return new Response("No such room", { status: 404 });
    if (this.ctx.getWebSockets().length >= MAX_PLAYERS * 3) return new Response("Room is full", { status: 503 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server); // hibernation: an idle room uses no compute while players think
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    try {
      need(typeof raw === "string" && raw.length <= MAX_PACK_BYTES * 1.1, "That message is too large.");
      let msg: ClientMessage;
      try { msg = JSON.parse(raw); } catch { throw new RuleError("Malformed message."); }
      need(msg && typeof msg === "object", "Malformed message.");
      await this.handle(ws, msg);
    } catch (e) {
      if (!(e instanceof RuleError)) console.error(e);
      this.send(ws, { t: "error", message: e instanceof RuleError ? e.message : "That request couldn't be processed." });
    }
  }
  async webSocketClose() { this.broadcast(); }
  async webSocketError() { this.broadcast(); }
  async alarm() {
    if (this.ctx.getWebSockets().length) return void (await this.ctx.storage.setAlarm(Date.now() + IDLE_MS));
    await this.ctx.storage.deleteAll();
    this.meta = undefined; this.game = null; this.pack = builtIn();
  }

  private async handle(ws: WebSocket, msg: ClientMessage) {
    const m = this.meta;
    need(m, "This room has expired.");
    if (msg.t === "hello") {
      need(typeof msg.token === "string" && msg.token.length >= 16 && msg.token.length <= 64, "Bad token.");
      let p = m.players.find((x) => x.token === msg.token);
      if (!p) {
        need(m.players.length < MAX_PLAYERS, "This room is full.");
        p = { id: `p${m.nextId++}`, name: "", token: msg.token };
        m.players.push(p);
      }
      p.name = clean(msg.name, "Player");
      m.host ||= p.id;
      ws.serializeAttachment({ player: p.id } satisfies Attachment);
      await this.save();
      this.send(ws, { t: "pack", pack: this.table() });
      return this.broadcast();
    }

    const me = (ws.deserializeAttachment() as Attachment | null)?.player;
    need(me, "Say hello first.");
    const online = this.online(), isHost = this.host(online) === me;
    const known = (id: unknown) => m.players.some((x) => x.id === id);
    const seat = "id" in msg ? m.seats.find((x) => x.id === msg.id) : undefined;

    switch (msg.t) {
      case "act": {
        need(this.game, "The game hasn't started.");
        const holds = (hero: string) => m.seats.some((x) => x.id === hero && x.player === me);
        if (msg.hero === ENEMY) need(m.enemy && online.has(m.enemy) ? m.enemy === me : holds(currentHero(this.game).id), "You don't control the enemy.");
        else need(holds(msg.hero), "You don't control that hero.");
        need(msg.action && typeof msg.action === "object", "Malformed action.");
        this.game = reduce(this.table(), this.game, msg.hero, msg.action);
        break;
      }
      case "addHero": {
        const cls = byId(this.pack.classes, msg.classId), max = this.game?.rules.maxHeroes ?? rulesFor(this.pack, byId(this.pack.scenarios, m.scenario)).maxHeroes;
        need(m.seats.length < max, `This scenario allows at most ${max} heroes. You can ask to play an existing one.`);
        const s = { id: `h${m.nextId++}`, name: clean(msg.name, unusedName(cls.name, m.seats.map((x) => x.name))), classId: cls.id, player: me };
        if (this.game) this.game = addHero(this.table(), this.game, { id: s.id, name: s.name, classId: s.classId });
        m.seats.push(s);
        break;
      }
      case "requestHero":
        need(seat && seat.player !== me, "You can't ask for that hero.");
        if (online.has(seat.player)) seat.request = me;
        else { seat.player = me; delete seat.request; }
        break;
      case "giveHero":
        need(seat && (seat.player === me || isHost), "Only that hero's player or the host can hand it over.");
        need(known(msg.to), "No such player.");
        seat.player = msg.to;
        delete seat.request;
        break;
      case "declineHero":
        need(seat && (seat.player === me || seat.request === me), "You can't do that.");
        delete seat.request;
        break;
      case "enemy": {
        const free = !m.enemy || !online.has(m.enemy);
        need(msg.player === null || known(msg.player), "No such player.");
        need(isHost || m.enemy === me || (free && msg.player === me), "Someone else is playing the enemy.");
        m.enemy = msg.player;
        break;
      }
      case "backToLobby":
        need(isHost, "Only the host can do that.");
        this.game = null;
        break;
      default: {
        need(!this.game, "The game has already started.");
        if (msg.t === "removeHero") {
          need(seat && (seat.player === me || isHost), "You can't remove that hero.");
          m.seats = m.seats.filter((x) => x !== seat);
        } else {
          need(isHost, "Only the host can do that.");
          if (msg.t === "scenario") { m.scenario = byId(this.pack.scenarios, msg.id).id; delete this.campaign().cards; } // back to that scenario's own numbers
          else if (msg.t === "campaign") {
            const team = this.campaign();
            if (msg.lost !== undefined) team.lost = !!msg.lost;
            for (const a of ABILITIES) { const n = msg.cards?.[a]; if (n !== undefined) { need(Number.isInteger(n) && n >= 0 && n <= MAX_HONOR, `Choose a number from 0 to ${MAX_HONOR}.`); (team.cards ??= {})[a] = n; } }
          }
          else if (msg.t === "pack") {
            const sent = upgrade(msg.pack), problems = validatePack(sent);
            if (problems.length) return this.send(ws, { t: "error", message: "That pack has problems.", details: problems.slice(0, 20) });
            this.pack = withCards(sent as Pack);
            m.packVersion++;
            m.scenario = this.pack.scenarios[0].id;
            delete this.campaign().cards;
            m.seats = m.seats.filter((x) => this.pack.classes.some((c) => c.id === x.classId));
            await this.ctx.storage.put("pack", this.pack);
            for (const w of this.ctx.getWebSockets()) this.send(w, { t: "pack", pack: this.table() });
          } else if (msg.t === "start") {
            this.game = createGame(this.table(), m.scenario, m.seats.map(({ id, name, classId }) => ({ id, name, classId })), [...crypto.getRandomValues(new Int32Array(4))] as Rng, this.campaign());
            this.campaign().lost = false;
          } else need(false, "Unknown message.");
        }
      }
    }
    this.settle();
    await this.save();
    this.broadcast();
  }

  private shown?: { of: Pack; pack: Pack };
  /** The pack as players read it, with the sides' own names in the card texts. */
  private table(): Pack {
    if (this.shown?.of !== this.pack) this.shown = { of: this.pack, pack: withSideNames(this.pack) };
    return this.shown!.pack;
  }
  private campaign() { return (this.meta!.campaign ??= { lost: false }); }
  /** When a battle ends, its result goes into the team's record, once. */
  private settle() {
    const over = this.game?.over, team = this.campaign();
    if (!over || this.meta!.settled) { if (!this.game?.over) this.meta!.settled = false; return; }
    this.meta!.settled = true;
    if (over.result === "loss") team.lost = true;
  }
  private async save() {
    await this.ctx.storage.put({ meta: this.meta, game: this.game });
    await this.ctx.storage.setAlarm(Date.now() + IDLE_MS);
  }
  /** The host's powers pass to someone present while the host is away. */
  private host(online: Set<string>): string {
    const m = this.meta!;
    return online.has(m.host) ? m.host : m.players.find((x) => online.has(x.id))?.id ?? m.host;
  }
  private online(): Set<string> {
    return new Set(this.ctx.getWebSockets().filter((w) => w.readyState === WebSocket.OPEN).map((w) => (w.deserializeAttachment() as Attachment | null)?.player ?? ""));
  }
  private send(ws: WebSocket, msg: ServerMessage) { try { ws.send(JSON.stringify(msg)); } catch { /* already closed */ } }
  private broadcast() {
    const m = this.meta;
    if (!m) return;
    const online = this.online();
    const lobby: Lobby = {
      campaign: this.campaign(), enemy: m.enemy ?? null, code: m.code, host: this.host(online), scenario: m.scenario, packVersion: m.packVersion, seats: m.seats,
      players: m.players.map(({ id, name }) => ({ id, name, online: online.has(id) })), // tokens never leave the server
    };
    const state = this.game && publicView(this.game);
    for (const ws of this.ctx.getWebSockets()) {
      const you = (ws.deserializeAttachment() as Attachment | null)?.player;
      if (you) this.send(ws, { t: "sync", you, lobby, state });
    }
  }
}
