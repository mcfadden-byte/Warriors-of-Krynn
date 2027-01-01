import { ABILITIES, type Ability, type Pack, type PublicState } from "../engine/types";
import { ENEMY, MAX_KEY_MOMENT, byId, cap, tally, words, classAt, cardDef, currentHero, honorCounts, reachable, rulesFor, startingHand, tileDef, tileOf } from "../engine/rules";
import { MAX_HONOR, MAX_PACK_BYTES, type ClientMessage, type Lobby, type ServerMessage } from "../protocol";
import { board } from "./board";
import { PACK_KEY, PLAY_KEY } from "./keys";
import { btn } from "./cards";
import { h } from "./dom";
import { allyRow, heroPanel, honorPanel, isActing } from "./heroes";
import { addLines, draw, isVisual, play, playing, resetStage, stageNodes, waiting } from "./stage";
import { openRules } from "./encyclopedia";
import { zoomer } from "./zoom";
import { clearSelection, enemyName, ui, type View } from "./view";

const app = document.getElementById("app")!, toastEl = document.getElementById("toast")!;
const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};
const token = store.get("token") ?? crypto.randomUUID();
store.set("token", token);

let ws: WebSocket | null = null, retry = 0, joined = false;
let pack: Pack | null = null, lobby: Lobby | null = null, state: PublicState | null = null, you = "";
ui.name = store.get("name") ?? "";
let seen = -1; // number of the last event played, or -1 before the first sync
let changed = new Set<string>(); // tiles to flash after playback
let acted = false; // this player just used a card, power or encounter
const mapHost = h("div", { class: "scroll" }), zoom = zoomer(mapHost), mapArea = h("div", { class: "board-wrap" }, mapHost, zoom.controls);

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
    ({ you, lobby } = m);
    receive(m.state);
  };
  sock.onclose = () => {
    if (ws !== sock || !joined) return;
    if (!lobby && retry >= 2) { joined = false; ws = null; toast("Couldn't join that room. Check the code."); return render(); }
    setTimeout(connect, Math.min(8000, 500 * 2 ** retry++));
  };
}
/** Shows a new state. Events since the last one play over the old board first, and then the board updates. */
function receive(next: PublicState | null) {
  const beats = next?.beats ?? [], last = beats[beats.length - 1]?.n ?? 0, fresh = beats.filter((b) => b.n > seen).map((b) => b.beat);
  const replay = !!next && !!state && seen >= 0 && last >= seen && !document.hidden && (playing() || fresh.some(isVisual)); // plain results alone just appear
  const settle = () => {
    const before = state;
    changed = new Set(before && next ? next.tiles.filter((t) => JSON.stringify(t) !== JSON.stringify(before.tiles.find((o) => o.id === t.id))).map((t) => t.id) : []);
    state = next;
    clearSelection();
    render();
    changed.clear();
  };
  if (!next) { resetStage(); sendPending(); }
  seen = next ? last : -1;
  if (!replay) { if (playing()) resetStage(); else addLines(fresh); return settle(); }
  play(fresh, settle, next, acted);
  acted = false;
  render();
}
/** "Test play" in the editor leaves its pack in this browser. The first lobby hosted here picks it up. */
function sendPending() {
  const saved = lobby?.host === you && store.get(PLAY_KEY);
  if (!saved) return;
  store.set(PLAY_KEY, "");
  try { const { pack: mine, scenario } = JSON.parse(saved); send({ t: "pack", pack: mine }); send({ t: "scenario", id: scenario }); } catch { /* not a saved pack */ }
}
/** Loads whatever the editor last saved in this browser. */
function useEdited() {
  try { send({ t: "pack", pack: JSON.parse(store.get(PACK_KEY) ?? "") }); } catch { toast("The editor has nothing saved in this browser."); }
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
  const log = document.querySelector(".log"); if (log && ui.logOpen) log.scrollTop = log.scrollHeight;
  if (focusKey) {
    const el = focusKey.startsWith("tile:") ? app.querySelector<HTMLElement>(`[data-tile="${focusKey.slice(5)}"]`) : app.querySelector<HTMLElement>(`[data-key="${focusKey}"]`);
    el?.focus({ preventScroll: true });
    if (caret !== null && el instanceof HTMLInputElement) el.setSelectionRange(caret, caret);
  }
}
const field = (key: "name" | "code" | "heroName", label: string, max: number) =>
  h("input", { "data-key": key, "aria-label": label, placeholder: label, maxlength: max, value: ui[key], oninput: (e: Event) => { ui[key] = (e.target as HTMLInputElement).value; } });

function home() {
  return h("div", { class: "lobby" },
    h("h1", {}, "Warriors of Krynn"), h("p", { class: "muted" }, "Cooperative battles for 3 to 5 heroes. One player can run several heroes."),
    h("div", { class: "panel stack" }, field("name", "Your name", 24),
      code() ? btn(`Join room ${code()}`, join, { class: "main" }) : [
        btn("Create a room", createRoom, { class: "main" }),
        h("div", { class: "row" }, field("code", "Room code", 6), btn("Join", () => {
          if (!/^[A-Z2-9]{6}$/i.test(ui.code.trim())) return toast("Room codes have 6 letters or digits.");
          history.replaceState(null, "", `#${ui.code.trim().toUpperCase()}`); join();
        })),
      ]),
    h("p", {}, h("a", { href: "/editor" }, "Scenario editor"), h("span", { class: "muted" }, ": build your own maps, cards and goals.")),
    h("p", { class: "small muted" }, "This is an unofficial fan project. It is not affiliated with or endorsed by the makers of Dragonlance: Warriors of Krynn."));
}

const abilityName = (p: Pack, a: Ability) => p.abilityCards.find((c) => c.ability === a)?.name ?? a.toUpperCase();
function lobbyView(p: Pack, l: Lobby) {
  const host = l.host === you, sc = byId(p.scenarios, l.scenario);
  const rules = rulesFor(p, sc), honor = { ...honorCounts(p, sc), ...l.campaign.cards }, kinds = ABILITIES.filter((a) => p.honor?.some((c) => c.ability === a));
  const playerName = (id: string) => l.players.find((x) => x.id === id)?.name ?? "";
  const upload = async (e: Event) => {
    const input = e.target as HTMLInputElement, file = input.files?.[0];
    input.value = "";
    if (!file) return;
    if (file.size > MAX_PACK_BYTES) return toast("That file is too large (500 KB at most).");
    try { send({ t: "pack", pack: JSON.parse(await file.text()) }); } catch (x) { toast(`That file isn't valid JSON: ${(x as Error).message}`, 9000); }
  };
  return h("div", { class: "lobby" },
    h("div", { class: "row between" }, h("h1", {}, "Battle lobby"), btn("Rules", () => openRules(p, rules), { title: "Search the rules and cards" })),
    h("div", { class: "panel row" }, h("span", {}, "Room code"), h("span", { class: "code" }, l.code), btn("Copy invite link", () => navigator.clipboard.writeText(location.href).then(() => toast("Link copied."), () => toast(location.href, 15000)))),
    h("div", { class: "panel stack" }, h("h2", {}, sc.name), h("p", {}, sc.intro), sc.goal && h("p", {}, `Goal: ${sc.goal}`), h("p", { class: "small muted" }, `${cap(sc.tier ?? "recruit")} tier. Cards: ${p.name}`),
      host && p.scenarios.length > 1 && selectBox("scenario", "Scenario", p.scenarios, l.scenario, (id) => send({ t: "scenario", id })),
      host && h("label", { class: "stack small" }, "Load a scenario file saved from the editor", h("input", { type: "file", accept: ".json,application/json", onchange: upload })),
      host && h("div", { class: "row" }, store.get(PACK_KEY) && btn("Use my scenarios from the editor", useEdited), h("a", { href: "/editor" }, "Open the scenario editor"))),
    requests(p, l),
    h("div", { class: "panel stack" }, h("h2", {}, `Heroes (${l.seats.length} of ${rules.minHeroes} to ${rules.maxHeroes})`),
      l.seats.map((s) => h("div", { class: "seat" }, h("span", {}, `${s.name}, ${byId(p.classes, s.classId).name} `, h("span", { class: "muted small" }, `(${playerName(s.player)})`)), (s.player === you || host) && btn("Remove", () => send({ t: "removeHero", id: s.id })))),
      l.seats.length < rules.maxHeroes && heroForm(p)),
    h("div", { class: "panel stack" }, h("h2", {}, "Players"), roles(p, l)),
    h("div", { class: "panel stack" }, h("h2", {}, "Battle setup"),
      kinds.length > 0 && h("div", { class: "stack" }, h("h3", {}, "Honor cards"),
        host ? h("div", { class: "spins" }, kinds.map((a) => h("label", { class: "spin" }, h("span", {}, abilityName(p, a)), h("input", { type: "number", min: 0, max: MAX_HONOR, step: 1, value: honor[a], "data-key": `honor-${a}`, onchange: (e: Event) => {
          const box = e.target as HTMLInputElement, n = Math.min(MAX_HONOR, Math.max(0, Math.round(Number(box.value) || 0)));
          box.value = String(n); send({ t: "campaign", cards: { [a]: n } });
        } })))) : h("p", {}, kinds.filter((a) => honor[a]).map((a) => `${honor[a]} ${abilityName(p, a)}`).join(", ") || "None"),
        h("p", { class: "small muted" }, "The whole team shares these, and each works once per battle.")),
      host ? h("label", { class: "check" }, h("input", { type: "checkbox", "data-key": "lost", checked: l.campaign.lost, onchange: () => send({ t: "campaign", lost: !l.campaign.lost }) }), h("span", {}, "Lost the last battle: start with 2 equipment cards and 2 extra tactic tokens")) : l.campaign.lost && h("p", {}, "After the last loss, you start with 2 equipment cards and 2 extra tactic tokens.")),
    host && btn("Start the battle", () => send({ t: "start" }), { class: "main", disabled: l.seats.length < rules.minHeroes || l.seats.length > rules.maxHeroes }), host && l.seats.length !== Math.min(rules.maxHeroes, Math.max(rules.minHeroes, l.seats.length)) && h("p", { class: "muted" }, l.seats.length < rules.minHeroes ? `Add ${tally(rules.minHeroes - l.seats.length, "more hero", "more heroes")} to start. One player can run several.` : `Remove ${tally(l.seats.length - rules.maxHeroes, "hero", "heroes")} to start.`), !host && h("p", { class: "muted" }, "Waiting for the host to start."));
}
/** Picks a class and adds a hero, in the lobby or during a game. */
function heroForm(p: Pack) {
  if (!p.classes.some((c) => c.id === ui.classId)) ui.classId = p.classes[0].id;
  const sc = byId(p.scenarios, lobby!.scenario), picked = classAt(p, sc.tier, ui.classId), hand = startingHand(p, sc, ui.classId);
  return h("div", { class: "stack" },
    h("div", { class: "row" }, field("heroName", "Hero name (optional)", 24), selectBox("classId", "Class", p.classes, ui.classId, (id) => { ui.classId = id; render(); }),
      btn("Add hero", () => { send({ t: "addHero", name: ui.heroName, classId: ui.classId }); ui.heroName = ""; })),
    h("details", { class: "small", open: ui.classOpen, ontoggle: (e: Event) => { ui.classOpen = (e.target as HTMLDetailsElement).open; } }, h("summary", { class: "plain" }, `About the ${picked.name}`),
      h("p", {}, `Mastered ${picked.mastered.map((a) => a.toUpperCase()).join(", ")}. Starts with ${[...new Set(hand)].map((c) => `${hand.filter((x) => x === c).length} ${cardDef(p, c).name}`).join(", ")}.`),
      picked.powers.map((w) => h("p", { class: "muted" }, `${w.name} (${w.ability.toUpperCase()}): ${w.text}`))));
}
/** Who plays each hero and the enemy. Heroes you hold, or all of them if you host, can be handed over. */
function roles(p: Pack, l: Lobby) {
  const host = l.host === you, name = (x: { id: string; name: string; online: boolean }) => `${x.name}${x.id === you ? " (you)" : ""}${x.online ? "" : " (offline)"}`;
  const foe = l.players.find((x) => x.id === l.enemy), people = l.players.map((x) => ({ id: x.id, name: name(x) })), nobody = { id: "", name: "Nobody" };
  return [
    h("p", { class: "small muted" }, `Here now: ${l.players.filter((x) => x.online).map(name).join(", ")}`),
    h("div", { class: "role" }, h("span", { class: "enemy-text" }, enemyName(p)), host || foe?.id === you ? selectBox("role-enemy", `Who plays the ${enemyName(p)}`, [nobody, ...people], l.enemy ?? "", (id) => send({ t: "enemy", player: id || null }))
      : foe?.online ? h("span", {}, foe.name) : btn("Play the enemy", () => send({ t: "enemy", player: you }))),
    h("p", { class: "small muted" }, "The enemy player makes the enemy's choices, such as where fire goes. If nobody plays the enemy, whoever's turn it is makes those choices."),
    l.seats.filter((x) => x.player === you || host).map((x) => h("label", { class: "role" }, h("span", {}, x.name), selectBox(`role-${x.id}`, `Who plays ${x.name}`, people, x.player, (to) => send({ t: "giveHero", id: x.id, to })))),
  ];
}
function requests(p: Pack, l: Lobby) {
  return l.seats.filter((x) => x.request && x.player === you).map((x) => h("div", { class: "panel stack request", role: "status" },
    h("p", {}, `${l.players.find((k) => k.id === x.request)?.name} wants to play ${x.name}, your ${byId(p.classes, x.classId).name}.`),
    h("div", { class: "row" }, btn("Hand over", () => send({ t: "giveHero", id: x.id, to: x.request! }), { class: "main" }), btn("Keep", () => send({ t: "declineHero", id: x.id })))));
}
function selectBox(key: string, label: string, xs: { id: string; name: string }[], value: string, on: (id: string) => void) {
  return h("select", { "data-key": key, "aria-label": label, onchange: (e: Event) => on((e.target as HTMLSelectElement).value) }, xs.map((x) => h("option", { value: x.id, selected: x.id === value }, x.name)));
}

function game(p: Pack, s: PublicState) {
  const seats = new Set(lobby!.seats.filter((x) => x.player === you).map((x) => x.id)), mine = s.heroes.filter((x) => seats.has(x.id));
  const cur = currentHero(s), foe = lobby!.players.find((x) => x.id === lobby!.enemy && x.online);
  const v: View = { p, s, lobby: lobby!, you, mine, enemy: foe ? foe.id === you : seats.has(cur.id), busy: playing(), send, render, act: (hero, action) => { if (playing()) return; acted = ["playCard", "usePower", "encounter"].includes(action.type); send({ t: "act", hero, action }); } };
  const acting = isActing(v, cur), q = v.busy ? null : s.prompt;
  const reach = acting && s.turn.phase === "action" && s.turn.actions > 0 ? new Set(reachable(p, s, cur.tile).keys()) : new Set<string>();
  // When a question is about tiles, the board answers it too.
  const asked = q?.kind === "choose" ? q.heroes.find((id) => (id === ENEMY ? v.enemy : seats.has(id))) : undefined;
  const options = asked && q?.kind === "choose" ? q.options : [];
  for (const o of options) if (o.tile) reach.add(o.tile);
  const click = (id: string) => {
    const option = options.findIndex((o) => o.tile === id);
    if (asked && option >= 0) return v.act(asked, { type: "choose", option });
    ui.tile = ui.tile === id ? null : id;
    render();
  };
  const event = s.turn.event && byId(p.events, s.turn.event), sc = byId(p.scenarios, s.scenario), others = s.heroes.filter((x) => !seats.has(x.id));
  const status = s.over ? "The scenario is over." : v.busy ? "" : q ? waiting(v).replace(/\.$/, "") : `${cur.name}: ${{ event: "Draw an event card", action: `Take actions (${s.turn.actions} left)`, respite: "Take a respite", battle: "Battle" }[s.turn.phase]}`;
  const panels = [...mine].sort((a, b) => Number(b === cur) - Number(a === cur)); // the acting hero comes first
  draw(v);
  const drawn = board(p, s, ui.tile, reach, click, changed);
  mapHost.replaceChildren(drawn);
  zoom.update(`${lobby!.code}/${s.scenario}`, drawn.firstElementChild!.getAttribute("viewBox")!);
  return h("div", { class: "game" },
    h("div", { class: "top" }, h("div", {}, h("h1", {}, sc.name), h("p", { class: "muted" }, `Round ${s.round}. ${status}`)), h("div", { class: "row" }, btn("Rules", () => openRules(p, s.rules), { title: "Search the rules and cards" }), keyMoments(p, s))),
    h("div", { class: "table" }, mapArea, stageNodes()),
    h("div", { class: "side" },
      requests(p, lobby!),
      ui.tile && tileInfo(p, s, ui.tile),
      event && h("div", { class: "panel" }, h("h2", {}, event.index ? `${event.index}. ${event.name}` : event.name), h("p", {}, event.text), h("p", { class: "small muted" }, event.battle === "draw-again" ? "Reveals another event." : event.battle === "none" ? "No battle this turn." : `Ends with ${event.battle === "all-out" ? `an all-out battle ${event.noCommanders ? "without" : "with"} commanders` : "a skirmish"}.`)),
      (sc.goal || Object.keys(s.flags).length > 0) && h("div", { class: "panel" }, h("h2", {}, sc.goal ? "Goal" : "Scenario"), sc.goal && h("p", {}, sc.goal), Object.entries(s.flags).map(([k, n]) => h("p", {}, `${words(k)}: ${n}`))),
      others.length > 0 && h("div", { class: "panel stack" }, h("h2", {}, "Other heroes"), others.map((x) => allyRow(v, x))),
      h("div", { class: "panel stack" }, h("h2", {}, "Players"), roles(p, lobby!),
        s.heroes.length < s.rules.maxHeroes && !s.over && [h("h3", {}, "Add a hero"), heroForm(p)]),
      h("details", { class: "panel", open: ui.logOpen, ontoggle: (e: Event) => { ui.logOpen = (e.target as HTMLDetailsElement).open; } }, h("summary", {}, "Full log"), h("div", { class: "log", tabindex: 0, role: "log" }, s.log.map((x) => h("p", {}, x))))),
    h("div", { class: "mine" }, !mine.length && h("p", { class: "panel" }, foe?.id === you ? `You are playing the ${enemyName(p)}. Your choices appear over the board.` : "You don't have a hero yet. Add one, ask to play an existing one, or play the enemy, using the panels beside the board."), panels.map((x) => heroPanel(v, x)), honorPanel(v)));
}

function keyMoments(p: Pack, s: PublicState) {
  const list = byId(p.scenarios, s.scenario).keyMoments, now = list[s.keyMoment - 1]?.text;
  return h("div", { class: "moments" },
    h("div", { class: "track", role: "img", "aria-label": `Key moment ${s.keyMoment} of ${MAX_KEY_MOMENT}` }, h("span", { class: "track-name" }, "Key moment"),
      Array.from({ length: MAX_KEY_MOMENT + 1 }, (_, i) => h("span", { class: `spot${i === s.keyMoment ? " now" : i < s.keyMoment ? " past" : ""}` }, h("span", {}, i)))),
    now && h("p", { class: "small muted" }, now));
}

function tileInfo(p: Pack, s: PublicState, id: string) {
  const t = tileDef(p, s, id), st = tileOf(s, id);
  return h("div", { class: "panel stack small" }, h("h2", {}, t.name),
    st.tokens?.some((k) => k !== id) && h("p", { class: "muted" }, `Flank tokens: ${st.tokens.map((k) => cap(k.replace(/-/g, " "))).join(", ")}`),
    st.champions.map((id) => { const c = byId(p.champions, id); return h("p", {}, `${c.name}: ${c.ability.toUpperCase()} conflict, difficulty ${c.difficulty}. Leaving costs ${s.rules.championLeaveStress} stress.`); }),
    st.warEngine && (() => { const e = byId(p.warEngines ?? [], st.warEngine!); return h("p", { class: "enemy-text" }, `${e.index ? `${e.index} ` : ""}${e.name} (war engine, ${st.champions.length ? "crewed" : "not crewed"}): ${e.text}`); })(),
    t.power && h("p", {}, `${t.power.name}: ${t.power.text} Costs ${tally(t.power.cost, "action")} (${t.power.ability.toUpperCase()}).`),
    t.objectives?.map((o) => h("p", {}, `${o.name}: ${o.text} ${o.ability.toUpperCase()}, ${o.kind === "conflict" ? `difficulty ${o.difficulty}` : `costs ${tally(o.difficulty, "action")}`}.`)),
    st.commanders.map((c) => { const d = byId(p.commanders, c.id); return h("p", { class: `${d.side}-text` }, `${d.index ? `${d.index} ` : ""}${d.name}${st.controlled ? " (no effect)" : c.ready ? "" : " (shaken)"}: ${d.text}${d.refresh ? ` Refresh: ${tally(d.refresh.cost, "action")} (${d.refresh.ability.toUpperCase()}).` : ""}`); }),
    !!t.tags?.length && h("p", { class: "muted" }, cap(t.tags.join(", "))));
}

render();
if (code() && ui.name && store.get(PLAY_KEY)) join(); // arriving from "Test play"
