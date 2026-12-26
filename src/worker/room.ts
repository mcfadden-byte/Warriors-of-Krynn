// One Room per game. It owns the only authoritative state: clients send intentions, and the engine decides.
import { DurableObject } from "cloudflare:workers";
import demo from "../../packs/demo.json";
import { createGame, publicView, reduce } from "../engine/engine";
import { RuleError, byId, need } from "../engine/rules";
import type { Rng } from "../engine/rng";
import type { GameState, Pack } from "../engine/types";
import { validatePack } from "../engine/validate";
import { MAX_PACK_BYTES, type ClientMessage, type Lobby, type ServerMessage } from "../protocol";

export interface Env { ROOMS: DurableObjectNamespace<Room> }

interface Player { id: string; name: string; token: string }
interface Meta { code: string; host: string; scenario: string; packVersion: number; seats: Lobby["seats"]; players: Player[]; nextId: number }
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
      this.pack = (await ctx.storage.get<Pack>("pack")) ?? (demo as unknown as Pack);
      this.game = (await ctx.storage.get<GameState>("game")) ?? null;
    });
  }

  async create(code: string): Promise<boolean> {
    if (this.meta) return false;
    this.meta = { code, host: "", scenario: this.pack.scenarios[0].id, packVersion: 1, seats: [], players: [], nextId: 1 };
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
    this.meta = undefined; this.game = null; this.pack = demo as unknown as Pack;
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
      this.send(ws, { t: "pack", pack: this.pack });
      return this.broadcast();
    }

    const me = (ws.deserializeAttachment() as Attachment | null)?.player;
    need(me, "Say hello first.");
    const isHost = m.host === me;
    const seat = "id" in msg ? m.seats.find((x) => x.id === msg.id) : undefined;

    switch (msg.t) {
      case "act": {
        need(this.game, "The game hasn't started.");
        need(m.seats.some((x) => x.id === msg.hero && x.player === me), "You don't control that hero.");
        need(msg.action && typeof msg.action === "object", "Malformed action.");
        this.game = reduce(this.pack, this.game, msg.hero, msg.action);
        break;
      }
      case "takeHero":
        need(seat, "No such hero.");
        need(!this.online().has(seat.player), "That hero's player is still connected.");
        seat.player = me;
        break;
      case "backToLobby":
        need(isHost, "Only the host can do that.");
        this.game = null;
        break;
      default: {
        need(!this.game, "The game has already started.");
        if (msg.t === "addHero") {
          const cls = byId(this.pack.classes, msg.classId);
          need(m.seats.length < 8, "There are enough heroes.");
          m.seats.push({ id: `h${m.nextId++}`, name: clean(msg.name, unusedName(cls.name, m.seats.map((x) => x.name))), classId: cls.id, player: me });
        } else if (msg.t === "removeHero") {
          need(seat && (seat.player === me || isHost), "You can't remove that hero.");
          m.seats = m.seats.filter((x) => x !== seat);
        } else {
          need(isHost, "Only the host can do that.");
          if (msg.t === "scenario") m.scenario = byId(this.pack.scenarios, msg.id).id;
          else if (msg.t === "pack") {
            const problems = validatePack(msg.pack);
            if (problems.length) return this.send(ws, { t: "error", message: "That pack has problems.", details: problems.slice(0, 20) });
            this.pack = msg.pack as Pack;
            m.packVersion++;
            m.scenario = this.pack.scenarios[0].id;
            m.seats = m.seats.filter((x) => this.pack.classes.some((c) => c.id === x.classId));
            await this.ctx.storage.put("pack", this.pack);
            for (const w of this.ctx.getWebSockets()) this.send(w, { t: "pack", pack: this.pack });
          } else if (msg.t === "start") {
            this.game = createGame(this.pack, m.scenario, m.seats.map(({ id, name, classId }) => ({ id, name, classId })), [...crypto.getRandomValues(new Int32Array(4))] as Rng);
          } else need(false, "Unknown message.");
        }
      }
    }
    await this.save();
    this.broadcast();
  }

  private async save() {
    await this.ctx.storage.put({ meta: this.meta, game: this.game });
    await this.ctx.storage.setAlarm(Date.now() + IDLE_MS);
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
      code: m.code, host: m.host, scenario: m.scenario, packVersion: m.packVersion, seats: m.seats,
      players: m.players.map(({ id, name }) => ({ id, name, online: online.has(id) })), // tokens never leave the server
    };
    const state = this.game && publicView(this.game);
    for (const ws of this.ctx.getWebSockets()) {
      const you = (ws.deserializeAttachment() as Attachment | null)?.player;
      if (you) this.send(ws, { t: "sync", you, lobby, state });
    }
  }
}
