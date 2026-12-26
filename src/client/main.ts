import type { Action, CardInst, Hero, Pack, PublicState } from "../engine/types";
import { LINES, SIDES } from "../engine/types";
import { byId, canRespite, cardDef, currentHero, playable, reachable, reduced, rulesFor, test, tileDef, tileOf } from "../engine/rules";
import { MAX_PACK_BYTES, type ClientMessage, type Lobby, type ServerMessage } from "../protocol";
import { board } from "./board";
import { h } from "./dom";

const app = document.getElementById("app")!, toastEl = document.getElementById("toast")!;
const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};
const token = store.get("token") ?? crypto.randomUUID();
store.set("token", token);

let ws: WebSocket | null = null, retry = 0, joined = false;
let pack: Pack | null = null, lobby: Lobby | null = null, state: PublicState | null = null, you = "";
const ui = { name: store.get("name") ?? "", code: "", heroName: "", classId: "", tile: null as string | null, cards: new Set<string>(), dice: new Set<number>(), extra: 0, absorb: 0 };

const code = () => location.hash.slice(1).toUpperCase();
const send = (m: ClientMessage) => { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); else toast("Not connected. Reconnecting."); };
let toastTimer = 0;
function toast(text: string, ms = 4500) {
  toastEl.textContent = text; toastEl.hidden = false;
  clearTimeout(toastTimer); toastTimer = window.setTimeout(() => (toastEl.hidden = true), ms);
}

// ---------- Connection ----------
function connect() {
  const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/rooms/${code()}/ws`;
  const sock = (ws = new WebSocket(url));
  sock.onopen = () => { retry = 0; send({ t: "hello", token, name: ui.name }); };
  sock.onmessage = (e) => {
    const m = JSON.parse(e.data) as ServerMessage;
    if (m.t === "pack") { pack = m.pack; return; } // a sync always follows
    if (m.t === "error") return toast([m.message, ...(m.details ?? [])].join("\n"), m.details ? 15000 : 4500);
    ({ you, lobby, state } = m);
    ui.cards.clear(); ui.dice.clear(); ui.extra = 0; ui.absorb = 0;
    render();
  };
  sock.onclose = () => {
    if (ws !== sock || !joined) return;
    if (!lobby && retry >= 2) { joined = false; ws = null; toast("Couldn't join that room. Check the code."); return render(); }
    setTimeout(connect, Math.min(8000, 500 * 2 ** retry++));
  };
}
function join() {
  if (!ui.name.trim()) return toast("Enter your name first.");
  store.set("name", ui.name.trim());
  joined = true; retry = 0;
  connect(); render();
}
async function createRoom() {
  if (!ui.name.trim()) return toast("Enter your name first.");
  try {
    const r = await fetch("/api/rooms", { method: "POST" });
    if (!r.ok) throw new Error();
    history.replaceState(null, "", `#${(await r.json()).code}`);
    join();
  } catch { toast("Couldn't create a room. Try again."); }
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && joined && ws?.readyState === WebSocket.CLOSED) connect(); });
window.addEventListener("hashchange", () => location.reload());

// ---------- Rendering: rebuild everything from state on each change ----------
function render() {
  const focus = document.activeElement as HTMLInputElement | null;
  const focusKey = focus?.dataset?.key ?? (focus?.dataset?.tile ? `tile:${focus.dataset.tile}` : null);
  const caret = focus?.selectionStart ?? null;
  const scroll = document.querySelector(".scroll")?.scrollLeft ?? null;
  app.replaceChildren(!joined ? home() : !lobby || !pack ? h("p", { class: "loading" }, "Connecting") : state ? game(pack, state) : lobbyView(pack, lobby));
  const box = document.querySelector<HTMLElement>(".scroll");
  if (box) {
    if (scroll !== null) box.scrollLeft = scroll;
    else { const t = box.querySelector<HTMLElement>(".tile.active"); if (t) { const a = t.getBoundingClientRect(), b = box.getBoundingClientRect(); box.scrollLeft += a.left + a.width / 2 - (b.left + b.width / 2); } }
  }
  const log = document.querySelector(".log"); if (log) log.scrollTop = log.scrollHeight;
  if (focusKey) {
    const el = focusKey.startsWith("tile:") ? app.querySelector<HTMLElement>(`[data-tile="${focusKey.slice(5)}"]`) : app.querySelector<HTMLElement>(`[data-key="${focusKey}"]`);
    el?.focus({ preventScroll: true });
    if (caret !== null && el instanceof HTMLInputElement) el.setSelectionRange(caret, caret);
  }
}
const btn = (label: string, onclick: () => void, props: Record<string, unknown> = {}) => h("button", { onclick, ...props }, label);
const field = (key: "name" | "code" | "heroName", label: string, max: number) =>
  h("input", { "data-key": key, "aria-label": label, placeholder: label, maxlength: max, value: ui[key], oninput: (e: Event) => { ui[key] = (e.target as HTMLInputElement).value; } });

function home() {
  return h("div", { class: "lobby" },
    h("h1", {}, "Battle Lines"), h("p", { class: "muted" }, "Cooperative battles for 3 to 5 heroes. One player can run several heroes."),
    h("div", { class: "panel stack" }, field("name", "Your name", 24),
      code() ? btn(`Join room ${code()}`, join, { class: "main" }) : [
        btn("Create a room", createRoom, { class: "main" }),
        h("div", { class: "row" }, field("code", "Room code", 6), btn("Join", () => {
          if (!/^[A-Z2-9]{6}$/i.test(ui.code.trim())) return toast("Room codes have 6 letters or digits.");
          history.replaceState(null, "", `#${ui.code.trim().toUpperCase()}`); join();
        })),
      ]));
}

function lobbyView(p: Pack, l: Lobby) {
  const host = l.host === you, sc = byId(p.scenarios, l.scenario);
  const rules = rulesFor(p, sc);
  if (!p.classes.some((c) => c.id === ui.classId)) ui.classId = p.classes[0].id;
  const picked = byId(p.classes, ui.classId);
  const playerName = (id: string) => l.players.find((x) => x.id === id)?.name ?? "";
  const upload = async (e: Event) => {
    const input = e.target as HTMLInputElement, file = input.files?.[0];
    input.value = "";
    if (!file) return;
    if (file.size > MAX_PACK_BYTES) return toast("That file is too large (500 KB at most).");
    try { send({ t: "pack", pack: JSON.parse(await file.text()) }); } catch (x) { toast(`That file isn't valid JSON: ${(x as Error).message}`, 9000); }
  };
  return h("div", { class: "lobby" },
    h("h1", {}, "Muster"),
    h("div", { class: "panel row" }, h("span", { class: "code" }, l.code), btn("Copy invite link", () => navigator.clipboard.writeText(location.href).then(() => toast("Link copied."), () => toast(location.href, 15000)))),
    h("div", { class: "panel stack" }, h("h2", {}, sc.name), h("p", {}, sc.intro), h("p", { class: "small muted" }, `Pack: ${p.name}`),
      host && p.scenarios.length > 1 && selectBox("scenario", "Scenario", p.scenarios, l.scenario, (id) => send({ t: "scenario", id })),
      host && h("label", { class: "stack small" }, "Load a custom pack (JSON)", h("input", { type: "file", accept: ".json,application/json", onchange: upload }))),
    h("div", { class: "panel stack" }, h("h2", {}, `Heroes (${l.seats.length} of ${rules.minHeroes} to ${rules.maxHeroes})`),
      l.seats.map((s) => h("div", { class: "seat" }, h("span", {}, `${s.name}, ${byId(p.classes, s.classId).name} `, h("span", { class: "muted small" }, `(${playerName(s.player)})`)), (s.player === you || host) && btn("Remove", () => send({ t: "removeHero", id: s.id })))),
      h("div", { class: "row" }, field("heroName", "Hero name (optional)", 24),
        selectBox("classId", "Class", p.classes, ui.classId, (id) => { ui.classId = id; render(); }),
        btn("Add hero", () => { send({ t: "addHero", name: ui.heroName, classId: ui.classId }); ui.heroName = ""; })),
      h("div", { class: "small stack" }, h("p", {}, `${picked.name}: mastered ${picked.mastered.map((a) => a.toUpperCase()).join(" and ")}. Starts with ${picked.hand.map((c) => cardDef(p, c).name).join(", ")}.`),
        picked.powers.map((w) => h("p", { class: "muted" }, `${w.name} (${w.ability.toUpperCase()}): ${w.text}`)))),
    h("p", { class: "small muted" }, `In the room: ${l.players.filter((x) => x.online).map((x) => x.name).join(", ")}`),
    host ? btn("Start the battle", () => send({ t: "start" }), { class: "main", disabled: l.seats.length < rules.minHeroes || l.seats.length > rules.maxHeroes }) : h("p", { class: "muted" }, "Waiting for the host to start."));
}
function selectBox(key: string, label: string, xs: { id: string; name: string }[], value: string, on: (id: string) => void) {
  return h("select", { "data-key": key, "aria-label": label, onchange: (e: Event) => on((e.target as HTMLSelectElement).value) }, xs.map((x) => h("option", { value: x.id, selected: x.id === value }, x.name)));
}

function game(p: Pack, s: PublicState) {
  const mine = new Set(lobby!.seats.filter((x) => x.player === you).map((x) => x.id));
  const cur = currentHero(s), myTurn = mine.has(cur.id) && !s.prompt && !s.over;
  const reach = myTurn && s.turn.phase === "action" && s.turn.actions > 0 ? reachable(p, s, cur.tile) : new Map<string, number>();
  const act = (hero: string, action: Action) => send({ t: "act", hero, action });
  const event = s.turn.event && byId(p.events, s.turn.event);
  const sc = byId(p.scenarios, s.scenario);
  const flags = Object.entries(s.flags).map(([k, v]) => `${k}: ${v}`).join(", ");

  return h("div", { class: "game" },
    h("div", { class: "top" }, h("h1", {}, sc.name),
      h("span", { class: "muted" }, `Round ${s.round}. Key moment ${s.keyMoment} of ${sc.keyMoments.length}. ${cur.name}: ${s.turn.phase} phase${s.turn.phase === "action" ? `, ${s.turn.actions} actions left` : ""}.${flags ? ` ${flags}.` : ""}`)),
    h("div", { class: "stack" }, h("div", { class: "scroll" }, board(p, s, ui.tile, new Set(reach.keys()), (id) => { ui.tile = ui.tile === id ? null : id; render(); })), ui.tile && tileInfo(p, s, ui.tile)),
    h("div", { class: "side" },
      s.over && h("div", { class: "panel prompt stack" }, h("h2", {}, { win: "Victory", hold: "The line holds", loss: "Defeat" }[s.over.result]), h("p", {}, s.over.text), lobby!.host === you && btn("Back to lobby", () => send({ t: "backToLobby" }), { class: "main" })),
      event && h("div", { class: "panel" }, h("h2", {}, event.name), h("p", {}, event.text), h("p", { class: "small muted" }, event.battle === "none" ? "No battle this turn." : `Ends with ${event.battle === "all-out" ? "an all-out battle" : "a skirmish"}.`)),
      s.battle?.card && unitCardPanel(p, s.battle.card),
      s.roll && (s.roll.open || s.prompt) && dicePanel(s),
      s.prompt && promptPanel(p, s, mine, act),
      myTurn && turnPanel(p, s, cur, reach, act),
      !s.over && !s.prompt && !myTurn && h("p", { class: "panel muted" }, `Waiting for ${cur.name}.`),
      h("div", { class: "panel stack" }, h("h2", {}, "Heroes"), s.heroes.map((x) => heroRow(p, s, x, mine.has(x.id)))),
      h("div", { class: "panel" }, h("h2", {}, "Log"), h("div", { class: "log", tabindex: 0, role: "log" }, s.log.map((x) => h("p", {}, x)))),
    ));
}

function tileInfo(p: Pack, s: PublicState, id: string) {
  const t = tileDef(p, s, id), st = tileOf(s, id);
  return h("div", { class: "panel stack small" }, h("h2", {}, t.name),
    st.champion && (() => { const c = byId(p.champions, st.champion!); return h("p", {}, `${c.name}: ${c.ability.toUpperCase()} conflict, difficulty ${c.difficulty}. ${c.text ?? ""}`); })(),
    t.power && h("p", {}, `${t.power.name}: ${t.power.text} Costs ${t.power.cost} actions (${t.power.ability.toUpperCase()}).`),
    t.objectives?.map((o) => h("p", {}, `${o.name}: ${o.text} ${o.ability.toUpperCase()}, ${o.kind === "conflict" ? `difficulty ${o.difficulty}` : `costs ${o.difficulty} actions`}.`)),
    st.commanders.map((c) => { const d = byId(p.commanders, c.id); return h("p", { class: `${d.side}-text` }, `${d.name}${c.ready ? "" : " (shaken)"}: ${d.text}${d.refresh ? ` Refresh: ${d.refresh.cost} actions (${d.refresh.ability.toUpperCase()}).` : ""}`); }),
    !!t.tags?.length && h("p", { class: "muted" }, t.tags.join(", ")));
}

const toggle = <T,>(set: Set<T>, x: T) => { set.has(x) ? set.delete(x) : set.add(x); render(); };
function cardButton(p: Pack, c: CardInst, onclick: () => void, on = false) {
  const d = cardDef(p, c.card);
  return h("button", { class: `card${on ? " on" : ""}`, "data-key": c.uid, "aria-pressed": String(on), onclick }, h("strong", {}, `${d.name}${d.ability ? ` (${d.ability.toUpperCase()})` : ""}`), h("span", {}, d.text));
}
function unitCardPanel(p: Pack, k: { id: string; difference: number }) {
  const c = byId(p.unitCards, k.id);
  return h("div", { class: "panel" }, h("h2", { class: `${c.side}-text` }, `${p.sideNames?.[c.side] ?? c.side} ${c.line} card`), h("p", {}, c.text), h("p", { class: "small muted" }, `Combat strength difference: ${k.difference}.`));
}
function dicePanel(s: PublicState) {
  const picking = s.prompt?.kind === "dice";
  return h("div", { class: "panel stack" }, h("h2", {}, s.roll!.label),
    h("div", { class: "dice" }, s.roll!.faces.map((f, i) => picking
      ? h("button", { class: `die ${f}${ui.dice.has(i) ? " on" : ""}`, "data-key": `die${i}`, "aria-pressed": String(ui.dice.has(i)), onclick: () => toggle(ui.dice, i) }, f)
      : h("span", { class: `die ${f}` }, f))),
    s.roll!.use.kind === "conflict" && h("p", { class: "small muted" }, `Needs ${s.roll!.use.difficulty} hits.`),
    s.roll!.bonus > 0 && h("p", { class: "small" }, `+${s.roll!.bonus} hits`));
}

function promptPanel(p: Pack, s: PublicState, mine: Set<string>, act: (h: string, a: Action) => void) {
  const q = s.prompt!, names = q.heroes.map((id) => byId(s.heroes, id).name).join(", ");
  const heroes = q.heroes.filter((id) => mine.has(id)).map((id) => byId(s.heroes, id));
  if (!heroes.length) return h("p", { class: "panel muted" }, `Waiting for ${names}.`);
  const body = (x: Hero) => {
    switch (q.kind) {
      case "response": {
        const o = playable(p, x, q.timing), all = [...x.hand, ...x.equipment];
        const powers = [...new Map(o.powers.map((w) => [w.power, w.uid]))];
        return [h("p", {}, { afterDice: "Respond to the dice?", battleStart: "The battle is about to start. Respond?", unitCard: "Respond before the unit card resolves?" }[q.timing]),
          o.cards.map((uid) => cardButton(p, byId(all.map((c) => ({ ...c, id: c.uid })), uid), () => act(x.id, { type: "playCard", uid }))),
          powers.map(([power, uid]) => powerButton(p, x, power, () => act(x.id, { type: "usePower", power, uid }))),
          btn("Pass", () => act(x.id, { type: "pass" }), { class: "main" })];
      }
      case "absorb": return [h("p", {}, `${q.n} hit(s) on the allied ${q.target.line} line. Each hit you absorb costs 1 stress.`),
        h("div", { class: "row" }, Array.from({ length: Math.min(q.n, 12) + 1 }, (_, n) => btn(n ? `Absorb ${n}` : "Absorb none", () => act(x.id, { type: "absorb", n }))))];
      case "overflow": return [h("p", {}, `Stress is at its limit. Discard ${q.n} card(s).`), [...x.hand, ...x.equipment].map((c) => cardButton(p, c, () => act(x.id, { type: "discard", uid: c.uid })))];
      case "dice": return [h("p", {}, `Select up to ${q.max} dice above.`), btn(`${q.ignore ? "Ignore" : "Reroll"} ${ui.dice.size}`, () => act(x.id, { type: "pickDice", dice: [...ui.dice] }), { class: "main", disabled: ui.dice.size > q.max })];
      case "returnCards": return [h("p", {}, `Return up to ${q.max} card(s) to hand.`), x.discard.map((c) => cardButton(p, c, () => toggle(ui.cards, c.uid), ui.cards.has(c.uid))),
        btn("Return selected", () => act(x.id, { type: "pickCards", cards: [...ui.cards] }), { class: "main", disabled: ui.cards.size > q.max })];
      case "choose": return [h("p", {}, q.text), q.options.map((o, i) => btn(o.label, () => act(x.id, { type: "choose", option: i })))];
    }
  };
  return h("div", { class: "panel prompt stack" }, heroes.map((x) => h("div", { class: "stack" }, h("h2", {}, x.name), body(x))));
}
function powerButton(p: Pack, x: Hero, id: string, onclick: () => void, disabled = false) {
  const w = byId(byId(p.classes, x.classId).powers, id);
  return h("button", { class: "card", onclick, disabled }, h("strong", {}, w.name), h("span", {}, `${w.text} Discard ${w.ability.toUpperCase()}${w.timing === "action" ? ", 1 action" : ""}.`));
}

function turnPanel(p: Pack, s: PublicState, x: Hero, reach: Map<string, number>, act: (h: string, a: Action) => void) {
  const go = (a: Action) => act(x.id, a);
  if (s.turn.phase === "event") return h("div", { class: "panel prompt stack" }, h("h2", {}, `${x.name}'s turn`), btn("Draw event", () => go({ type: "drawEvent" }), { class: "main" }));

  if (s.turn.phase === "respite") {
    const total = s.rules.respiteAmount, cards = [...ui.cards], left = Math.max(0, total - cards.length), heal = Math.min(left, x.stress);
    return h("div", { class: "panel prompt stack" }, h("h2", {}, "Respite"), h("p", {}, `Return cards or recover stress, ${total} in total.`),
      x.discard.map((c) => cardButton(p, c, () => toggle(ui.cards, c.uid), ui.cards.has(c.uid))),
      btn(`Return ${cards.length} card(s), recover ${heal} stress`, () => go({ type: "respite", stress: heal, cards }), { class: "main", disabled: cards.length > total }));
  }

  const def = tileDef(p, s, x.tile), st = tileOf(s, x.tile), left = s.turn.actions;
  const matching = (ability: string) => x.hand.filter((c) => ui.cards.has(c.uid) && cardDef(p, c.card).ability === ability).map((c) => c.uid);
  const fight = (name: string, ability: Parameters<typeof reduced>[2], difficulty: number, objective?: string) => {
    const cards = matching(ability);
    return btn(`Fight ${name}: ${1 + ui.extra + cards.length} dice, needs ${reduced(p, x, ability, difficulty)} (${ability.toUpperCase()}), ${1 + ui.extra} action(s)`, () => go({ type: "conflict", objective, actions: ui.extra, cards }), { disabled: 1 + ui.extra > left });
  };
  const encounter = (name: string, ability: Parameters<typeof reduced>[2], cost: number, target: "power" | "commander" | "objective", id?: string) => {
    const cards = matching(ability), c = reduced(p, x, ability, cost, cards.length);
    return btn(`${name}: ${c} action(s) (${ability.toUpperCase()})${cards.length ? `, discarding ${cards.length}` : ""}`, () => go({ type: "encounter", target, id, cards }), { disabled: c > left || s.turn.encounterUsed || !!st.champion });
  };
  const open = (def.objectives ?? []).filter((o) => (o.repeatable || !st.done.includes(o.id)) && (!o.requires || test(s, o.requires, x.tile)));
  const fights = [
    st.champion && (() => { const c = byId(p.champions, st.champion!); return fight(c.name, c.ability, c.difficulty); })(),
    ...open.filter((o) => o.kind === "conflict").map((o) => fight(o.name, o.ability, o.difficulty, o.id)),
  ].filter(Boolean) as HTMLElement[];
  const chosen = x.hand.concat(x.equipment).filter((c) => ui.cards.has(c.uid));
  const canPlay = chosen.length === 1 && ["action", "free"].includes(cardDef(p, chosen[0].card).timing);
  const powers = (["action", "free"] as const).flatMap((t) => playable(p, x, t).powers.map((w) => ({ ...w, cost: t === "action" ? 1 : 0 })));
  const byPower = new Map(powers.map((w) => [w.power, powers.find((v) => v.power === w.power && ui.cards.has(v.uid)) ?? w]));
  const move = ui.tile && reach.get(ui.tile);

  return h("div", { class: "panel prompt stack" }, h("h2", {}, `${x.name}: ${left} action(s) left`),
    move !== null && move !== undefined ? btn(`Move to ${tileDef(p, s, ui.tile!).name}${move ? ` (${move} stress)` : ""}`, () => go({ type: "move", to: ui.tile! }), { class: "main" }) : reach.size > 0 && h("p", { class: "small muted" }, "Select a highlighted tile to move."),
    fights,
    fights.length > 0 && h("div", { class: "row small" }, "Extra actions for dice", btn("-", () => { ui.extra--; render(); }, { disabled: ui.extra < 1, "aria-label": "Fewer" }), String(ui.extra), btn("+", () => { ui.extra++; render(); }, { disabled: ui.extra + 2 > left, "aria-label": "More" })),
    def.power && encounter(def.power.name, def.power.ability, def.power.cost, "power"),
    open.filter((o) => o.kind === "examine").map((o) => encounter(o.name, o.ability, o.difficulty, "objective", o.id)),
    st.commanders.filter((c) => !c.ready).map((c) => { const d = byId(p.commanders, c.id); return d.side === "alliance" && d.refresh ? encounter(`Rally ${d.name}`, d.refresh.ability, d.refresh.cost, "commander", c.id) : null; }),
    st.lines && SIDES.flatMap((side) => LINES.filter((l) => st.lines![side][l].fire > 0).map((line) => btn(`Put out fire (${side} ${line}): 1 action`, () => go({ type: "putOutFire", side, line }), { disabled: left < 1 }))),
    h("h3", {}, "Cards"), h("p", { class: "small muted" }, "Select cards to play, or to discard toward a fight or encounter."),
    [...x.hand, ...x.equipment].map((c) => cardButton(p, c, () => toggle(ui.cards, c.uid), ui.cards.has(c.uid))),
    canPlay && btn(`Play ${cardDef(p, chosen[0].card).name}${cardDef(p, chosen[0].card).timing === "action" ? ": 1 action" : ": free"}`, () => go({ type: "playCard", uid: chosen[0].uid }), { class: "main", disabled: cardDef(p, chosen[0].card).timing === "action" && left < 1 }),
    byPower.size > 0 && h("h3", {}, "Powers"),
    [...byPower.values()].map((w) => powerButton(p, x, w.power, () => go({ type: "usePower", power: w.power, uid: w.uid }), w.cost > left)),
    transfers(p, s, x, left, go),
    btn(`End actions${canRespite(s, x) ? " and rest" : " (no respite here)"}`, () => go({ type: "endActions" })));
}
function transfers(p: Pack, s: PublicState, x: Hero, left: number, go: (a: Action) => void) {
  return s.heroes.filter((o) => o !== x && o.tile === x.tile).flatMap((o) => [
    ...x.equipment.map((c) => btn(`Give ${cardDef(p, c.card).name} to ${o.name}: 1 action`, () => go({ type: "transfer", from: x.id, to: o.id, uid: c.uid }), { disabled: left < 1 })),
    ...o.equipment.map((c) => btn(`Take ${cardDef(p, c.card).name} from ${o.name}: 1 action`, () => go({ type: "transfer", from: o.id, to: x.id, uid: c.uid }), { disabled: left < 1 })),
  ]);
}
function heroRow(p: Pack, s: PublicState, x: Hero, mine: boolean) {
  const c = byId(p.classes, x.classId), names = (xs: CardInst[]) => xs.map((k) => cardDef(p, k.card).name).join(", ") || "none";
  const seat = lobby!.seats.find((k) => k.id === x.id), away = !!seat && !lobby!.players.find((k) => k.id === seat.player)?.online;
  return h("div", { class: "hero small" }, h("h3", {}, `${x.name}${x.name === c.name ? "" : `, ${c.name}`}${mine ? " (you)" : ""}`),
    h("span", {}, `Stress ${x.stress} of ${s.rules.maxStress}. Mastered: ${c.mastered.map((a) => a.toUpperCase()).join(", ")}.`),
    h("span", { class: "muted" }, `Hand: ${names(x.hand)}. Equipment: ${names(x.equipment)}. Discard: ${x.discard.length}.`),
    h("span", { class: "muted" }, `Powers left: ${c.powers.filter((w) => !x.usedPowers.includes(w.id)).map((w) => w.name).join(", ") || "none"}.`),
    away && !mine && btn("Player offline: take over", () => send({ t: "takeHero", id: x.id })));
}

render();
