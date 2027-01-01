// The stage sits over the board. It plays what just happened, one step at a time, then asks the next question.
import type { Beat, Hero, PublicState } from "../engine/types";
import { handOf, cardDef, ENEMY, FACE_NAME, LINE_NAME, byId, tally, playable, tileDef, tileOf } from "../engine/rules";
import { suggest } from "../engine/lines";
import { btn, cardButton, lineSpaces, powerButton, selected, toggle } from "./cards";
import { h } from "./dom";
import { LINE_ICON, abilityClass, faceIcons, icon, type IconName } from "./icons";
import { nameOf, sideName, ui, type View } from "./view";

type Card = Extract<Beat, { kind: "card" }>;
type Dice = Extract<Beat, { kind: "dice" }>;
interface Scene { top: Exclude<Beat, { kind: "dice" | "line" }> | null; dice: Dice | null; lines: string[] }

const stage = h("div", { class: "stage", hidden: true });
const live = h("p", { class: "sr-only", "aria-live": "polite" });
let scene: Scene | null = null;
/** How long steps stay up. Raise it to slow everything down. */
const PACE = 2.5;
let queue: Beat[] = [], timer = 0, done: (() => void) | null = null;
let view: View | null = null;
const calm = matchMedia("(prefers-reduced-motion: reduce)");

export const playing = () => done !== null;
export const hasScene = () => scene !== null;
export const isVisual = (b: Beat) => b.kind !== "line";

// ---------- Playback ----------
let next: PublicState | null = null, quick = false;
/** Plays beats in order, then calls `then`. Beats added during playback join the end. `mine` = this player just caused the first card, and has read it. */
export function play(beats: Beat[], then: () => void, to: PublicState, mine = false) {
  queue.push(...beats);
  const running = playing();
  done = then; next = to;
  if (running) return;
  quick = mine;
  ui.boardFirst = false; // otherwise the cards play unseen
  step();
}
/** Adds plain results to the card on screen without stopping to play them. */
export function addLines(beats: Beat[]) { for (const b of beats) if (b.kind === "line" && scene) scene.lines = [...scene.lines, b.text].slice(-5); }
/** Whether dice still matter to what is being asked. */
const rollMatters = (s: PublicState) => !!s.roll && (s.roll.open || !!s.battle || s.prompt?.kind === "absorb");
const sameCard = (s: PublicState) => !s.source || (!!scene?.top && say(s.source) === say(scene.top));
function step() {
  clearTimeout(timer);
  const b = queue.shift();
  if (!b) return finish();
  let chars = 0;
  if (b.kind === "line") {
    const lines = [b.text];
    while (queue[0]?.kind === "line") lines.push((queue.shift() as Extract<Beat, { kind: "line" }>).text); // results of one card appear together
    if (!scene) return step(); // a plain result with nothing to attach to is only in the log
    scene.lines = [...scene.lines, ...lines].slice(-5);
    chars = lines.join("").length;
    live.textContent = lines.join(" ");
  } else {
    if (b.kind === "dice") {
      const keep = scene?.top?.kind === "card" && ["unit", "commander", "power", "ability", "event"].includes(scene.top.deck);
      scene = { top: keep ? scene!.top : null, dice: b, lines: b.note && scene ? scene.lines : [] };
    } else if (b.kind === "card" && (b.deck === "ability" || b.deck === "power" || b.deck === "equipment") && scene?.dice) {
      scene.lines = [...scene.lines, `${b.sub}: ${b.title}. ${b.text}`].slice(-5); // responses stay with the dice they change
    } else scene = { top: b, dice: null, lines: [] };
    live.textContent = say(b);
  }
  // If the next question keeps this on screen, there is nothing to wait for.
  if (!queue.length && next?.prompt && !next.over && (scene!.dice ? rollMatters(next) : sameCard(next))) { finish(); if (!calm.matches) animate(b); return; }
  draw();
  if (!calm.matches) animate(b);
  const pace = quick ? 1 : PACE, own = quick && b.kind === "card" && ["ability", "power", "equipment", "tile"].includes(b.deck);
  if (b.kind === "dice" || (b.kind !== "line" && !own)) quick = false; // something new, so give it time
  timer = window.setTimeout(step, own ? 900 : b.kind === "dice" ? PACE * 2100 : b.kind === "line" ? pace * Math.min(2600, 900 + 14 * chars) : PACE * Math.min(5200, 1300 + 32 * say(b).length));
}
function finish() {
  clearTimeout(timer);
  queue = [];
  const then = done;
  done = null;
  then?.(); // renders the new state, which redraws the stage
}
function skip() {
  // Jump to the last picture so the player still sees how it ended.
  const last = queue.map((b, i) => (isVisual(b) ? i : -1)).reduce((a, b) => Math.max(a, b), -1);
  if (last >= 0) {
    const rest = queue.slice(last), top = rest[0];
    scene = top.kind === "dice" ? { top: null, dice: top, lines: [] } : { top: top as Scene["top"], dice: null, lines: [] };
    queue = rest;
  }
  for (const b of queue) if (b.kind === "line" && scene) scene.lines = [...scene.lines, b.text].slice(-5);
  finish();
}
export function resetStage() { clearTimeout(timer); queue = []; done = null; scene = null; stage.hidden = true; }

function say(b: Beat): string {
  switch (b.kind) {
    case "line": return b.text;
    case "card": return `${b.title}. ${b.text}`;
    case "dice": return `${b.note ?? b.label}: ${b.faces.map((f) => FACE_NAME[f]).join(", ")}`;
    case "keyMoment": return `Key moment ${b.value}. ${b.text}`;
    case "battle": return `${b.allOut ? "All-out battle" : "Skirmish"} at ${b.tile}: ${b.lines.map((l) => LINE_NAME[l]).join(", ")}`;
  }
}
function animate(b: Beat) {
  if (b.kind === "dice") {
    stage.querySelectorAll(".die").forEach((d, i) => {
      d.animate([{ transform: `translateY(-46px) rotate(${i % 2 ? 300 : -300}deg) scale(.6)`, opacity: 0 }, { transform: "translateY(5px) rotate(0)", opacity: 1, offset: 0.75 }, { transform: "none" }],
        { duration: 1300, delay: i * 140, easing: "cubic-bezier(.2,.8,.3,1)", fill: "backwards" });
    });
  } else if (b.kind === "line") stage.querySelector(".results")?.lastElementChild?.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], 220);
  else stage.querySelector(".drawn")?.animate([{ opacity: 0, transform: "perspective(700px) rotateY(88deg)" }, { opacity: 1, transform: "none" }], { duration: 850, easing: "ease-out" });
}

// ---------- Drawing ----------
const DECK: Record<Card["deck"], string> = { event: "Event card", unit: "Unit card", commander: "Commander", ability: "Ability card", power: "Class power", equipment: "Equipment", tile: "Encounter", champion: "Champion", flank: "Flank decided", engine: "War engine", setup: "Before the battle" };
function topView(t: NonNullable<Scene["top"]>) {
  if (t.kind === "keyMoment") return h("div", { class: "drawn moment" }, h("span", { class: "small" }, "Key moment"), h("span", { class: "huge" }, t.value), h("p", {}, t.text));
  if (t.kind === "battle") return h("div", { class: "drawn" }, h("span", { class: "small" }, t.tile), h("h2", {}, t.allOut ? "All-out battle" : "Skirmish"),
    h("div", { class: "row center" }, t.lines.map((l) => h("span", { class: "fighter" }, icon(LINE_ICON[l], 34), LINE_NAME[l])), t.commanders && h("span", { class: "fighter" }, icon("cha", 34), "Commanders")));
  const glyph: IconName = t.ability ?? (t.deck === "equipment" ? "equipment" : t.deck === "commander" ? "cha" : t.deck === "champion" || t.deck === "engine" ? "stress" : "hit");
  return h("div", { class: `drawn ${abilityClass(t.ability)} ${t.side ?? ""}` }, h("span", { class: "small" }, t.index ? `${DECK[t.deck]} ${t.index}` : DECK[t.deck]), t.deck !== "event" && t.deck !== "flank" && t.deck !== "setup" && icon(glyph, 30), h("h2", {}, t.title), h("p", {}, t.text), t.sub && h("p", { class: "small sub" }, t.sub));
}
function diceView(d: Dice, v: View | null) {
  const q = v && !playing() ? v.s.prompt : null, picking = q?.kind === "dice" && v!.mine.some((x) => q.heroes.includes(x.id));
  const hits = d.faces.reduce((n, f) => n + (f === "hit" ? 1 : f === "double" ? 2 : 0), d.bonus), woe = d.faces.filter((f) => f === "woe").length;
  return h("div", { class: "rolled" }, h("h3", {}, d.label), d.note && h("p", { class: "small" }, d.note),
    h("div", { class: "dice" }, d.faces.map((f, i) => {
      const on = ui.dice.has(i), props = { class: `die ${f}${on ? " on" : ""}`, title: FACE_NAME[f], "aria-label": FACE_NAME[f] };
      return picking ? h("button", { ...props, "data-key": `die${i}`, "aria-pressed": String(on), onclick: () => toggle(v!, ui.dice, i) }, faceIcons(f)) : h("span", { ...props, role: "img" }, faceIcons(f));
    })),
    h("p", {}, `${tally(hits, "hit")}${d.bonus ? ` (${d.bonus} added)` : ""}${woe ? `, ${woe} woe` : ""}${d.needs ? `. Needs ${d.needs}.` : "."}`));
}
/** After a reload there is no playback, so an open question is rebuilt from the state. */
function fromState(v: View): Scene | null {
  const s: PublicState = v.s, r = s.roll, k = s.battle?.card;
  const c = k && byId(v.p.unitCards, k.id);
  if (s.source) return { top: s.source, dice: r && rollMatters(s) ? { kind: "dice", label: r.label, faces: r.faces, bonus: r.bonus, ...(r.use.kind === "conflict" ? { needs: r.use.difficulty } : {}) } : null, lines: [] };
  const top: Scene["top"] = c ? { kind: "card", deck: "unit", title: c.name ?? `${sideName(v.p, c.side)} ${LINE_NAME[c.line]} attack`, text: c.text, sub: `Strength difference: ${k.difference}`, side: c.side } : null;
  const dice: Dice | null = r && rollMatters(s) ? { kind: "dice", label: r.label, faces: r.faces, bonus: r.bonus, ...(r.use.kind === "conflict" ? { needs: r.use.difficulty } : {}) } : null;
  return top || dice ? { top, dice, lines: [] } : null;
}

export function draw(v: View | null = view) {
  view = v;
  if (!v) return;
  const s = v.s, q = playing() ? null : s.prompt, over = playing() ? null : s.over;
  if (!q && !playing()) scene = null; // nothing left to explain, so uncover the board
  if (q && (!scene || (scene.dice && !rollMatters(s)))) scene = fromState(v);
  // Ask under the card that caused the question, not under a response or a drawn card shown since.
  if (q && scene && !scene.dice && s.source && say(s.source) !== (scene.top && say(scene.top))) scene = { top: s.source, dice: null, lines: [] };
  if (q?.kind === "dice" && scene?.dice && s.roll) scene.dice = { ...scene.dice, faces: s.roll.faces, bonus: s.roll.bonus };
  const show = !!(scene || q || over);
  stage.hidden = !show;
  if (!show) return stage.replaceChildren();
  const picture = scene && !ui.boardFirst && !over;
  stage.className = `stage${picture ? "" : " dock"}`;
  const answers = q && promptView(v);
  stage.replaceChildren(h("div", { class: `stage-box${q || over ? " asking" : ""}` },
    over && h("div", { class: "stack" }, h("h2", {}, { win: "Victory", hold: "The line holds", loss: "Defeat" }[over.result]), h("p", {}, over.text), over.result === "loss" && h("p", {}, "In the next battle, your team starts with 2 equipment cards and 2 tactic tokens."), v.lobby.host === v.you && btn("Back to lobby", () => v.send({ t: "backToLobby" }), { class: "main" })),
    picture && scene!.top && topView(scene!.top), picture && scene!.dice && diceView(scene!.dice, v),
    picture && scene!.lines.length > 0 && h("div", { class: "results" }, scene!.lines.map((l) => h("p", {}, l))),
    answers,
    playing() && h("div", { class: "row center" }, btn("Next", step, { "data-key": "next" }), queue.some(isVisual) && btn("Skip to the end", skip, { "data-key": "skip" })),
    q && s.back && (s.back === ENEMY ? v.enemy : v.mine.some((x) => x.id === s.back)) && btn("Back", () => v.act(s.back!, { type: "back" }), { "data-key": "back" }),
    q && scene && btn(ui.boardFirst ? "Show the card or dice" : "Look at the board", () => { ui.boardFirst = !ui.boardFirst; v.render(); }, { class: "quiet" })));
}
export const stageNodes = () => [stage, live];

// ---------- Questions ----------
/** Who must answer, who plays them, and what the question is. */
export function waiting(v: View): string {
  const q = v.s.prompt!, player = (id: string) => v.lobby.players.find((x) => x.id === (id === ENEMY ? (v.lobby.enemy ?? "") : v.lobby.seats.find((k) => k.id === id)?.player))?.name;
  if (q.heroes.some((id) => (id === ENEMY ? v.enemy : v.mine.some((x) => x.id === id)))) return `Your choice${q.heroes.length > 1 ? "" : ` for ${q.heroes[0] === ENEMY ? "the " : ""}${nameOf(v, q.heroes[0])}`}.`;
  const who = q.heroes.map((id) => { const name = nameOf(v, id), by = player(id); return by && by !== name ? `${name} (${by})` : name; }).join(", ");
  const about = { response: "choosing whether to play a card or power", absorb: "deciding whether to absorb hits", overflow: "choosing a card to lose to stress", dice: "choosing dice", returnCards: "choosing used cards to take back", units: "placing new units", choose: "" }[q.kind];
  return q.kind === "choose" ? `Waiting for ${who}. ${q.text}` : `Waiting for ${who}, ${about}.`;
}
/** One line of the board, left to right. Empty spaces can be picked for new units. */
function spacePicker(v: View, who: string, q: Extract<NonNullable<PublicState["prompt"]>, { kind: "units" }>) {
  const { p, s, act } = v, { side, line, tile } = q.target, l = tileOf(s, tile).lines![side][line], n = q.ready + q.shaken;
  const chosen = ui.spaces ??= n > 1 ? suggest(s.rules, l, n) : [];
  const kind = !q.ready ? "shaken " : q.shaken ? `(${q.shaken} shaken) ` : "", units = `new ${kind}${LINE_NAME[line]} ${n === 1 ? "unit" : "units"}`;
  const go = () => act(who, { type: "placeUnits", spaces: [...chosen].sort((a, b) => a - b) });
  const click = (i: number) => {
    if (n === 1) { ui.spaces = [i]; return act(who, { type: "placeUnits", spaces: [i] }); }
    ui.spaces = chosen.includes(i) ? chosen.filter((x) => x !== i) : [...chosen, i].slice(-n); // one more than allowed replaces the first
    v.render();
  };
  return [h("p", {}, `${sideName(p, side)} gets ${n === 1 ? "a" : n} ${units} at ${tileDef(p, s, tile).name}. ${n === 1 ? "Click the space where it stands." : "Click spaces to change where they stand, then confirm."}`), h("p", { class: "small muted" }, "Fire burns one half of a line at a time, so spreading out is safer."),
    lineSpaces(s.rules, l, side, line, (i, k) => ({ disabled: k !== "", chosen: chosen.includes(i), onclick: () => click(i), key: `space${i}` })),
    n > 1 && btn(`Place ${n} units`, go, { class: "main", disabled: chosen.length !== n, "data-key": "place-units" })];
}
function promptView(v: View) {
  const { p, s, act } = v, q = s.prompt!;
  const heroes = v.mine.filter((x) => q.heroes.includes(x.id));
  const enemy = v.enemy && q.heroes.includes(ENEMY);
  if (!heroes.length && !enemy) return h("p", { class: "muted" }, waiting(v));
  const pick = (who: string) => q.kind === "choose" && [h("p", {}, q.text + (q.options.some((o) => o.tile) ? " (or click it on the board)" : "")), h("div", { class: "row" }, q.options.map((o, i) => h("button", { class: o.note ? "noted" : undefined, onclick: () => act(who, { type: "choose", option: i }) }, h("span", {}, o.label), o.note && h("span", { class: "small muted" }, o.note))))];
  if (enemy) return h("div", { class: "stack" }, h("h3", { class: "enemy-text" }, v.lobby.players.some((x) => x.id === v.lobby.enemy && x.online) ? `You decide for the ${nameOf(v, ENEMY)}` : `Nobody is playing the ${nameOf(v, ENEMY)}, so you decide for it`), q.kind === "units" ? spacePicker(v, ENEMY, q) : pick(ENEMY));
  const body = (x: Hero) => {
    switch (q.kind) {
      case "response": {
        const o = playable(p, s, x, q.timing), all = [...handOf(s, x), ...x.equipment];
        const powers = [...new Map(o.powers.map((w) => [w.power, w.uid]))];
        return [h("p", {}, { afterDice: "The dice are rolled. Do you want to play a card or power to change them?", battleStart: "The battle is about to start. Do you want to play a card or power first?", unitCard: "This unit card is about to take effect. Do you want to play a card or power first?", championDefeated: "You defeated a champion. Do you want to play a card or power?", absorbed: `You absorbed ${tally(q.n ?? 0, "hit")}. Do you want to play a card or power?`, heroMoved: `A hero moved to ${tileDef(p, s, q.tile).name}. Do you want to play a card or power?`, turnStart: "Do you want to play a card or power before the event?" }[q.timing]),
          h("div", { class: "choices" }, o.cards.map((uid) => cardButton(p, all.find((c) => c.uid === uid)!, () => act(x.id, { type: "playCard", uid }))),
            powers.map(([power, uid]) => powerButton(p, s, x, power, () => act(x.id, { type: "usePower", power, uid })))),
          btn("No, continue", () => act(x.id, { type: "pass" }), { class: "main", "data-key": `pass-${x.id}` })];
      }
      case "absorb": return [h("p", {}, `${tally(q.n, "hit")} on the allied ${LINE_NAME[q.target.line]} line at ${tileDef(p, s, q.target.tile).name}${q.destroy ? ". Units that take a hit are removed" : ""}. Each hit you absorb costs 1 stress (you have ${x.stress} of ${s.rules.maxStress}).`),
        h("div", { class: "row" }, Array.from({ length: Math.min(q.n, 12) + 1 }, (_, n) => btn(n ? `Absorb ${n}` : "Absorb none", () => act(x.id, { type: "absorb", n }))))];
      case "overflow": return [h("p", {}, `Stress is at its limit. Lose ${tally(q.n, "card")} for the rest of the battle.`), h("div", { class: "choices" }, x.hand.map((c) => cardButton(p, c, () => act(x.id, { type: "discard", uid: c.uid }))))];
      case "dice": return [h("p", {}, `Click up to ${tally(q.max, "die", "dice")} above to ${q.ignore ? "ignore" : "reroll"}.`), btn(ui.dice.size ? `${q.ignore ? "Ignore" : "Reroll"} ${tally(ui.dice.size, "die", "dice")}` : "Keep the roll as it is", () => act(x.id, { type: "pickDice", dice: [...ui.dice] }), { class: "main", disabled: ui.dice.size > q.max })];
      case "returnCards": return [h("p", {}, `Choose up to ${tally(q.max, "used card")} to take back into your hand.`), h("div", { class: "choices" }, x.discard.filter((c) => !q.not || cardDef(p, c.card).ability !== q.not).map((c) => cardButton(p, c, () => toggle(v, ui.cards, c.uid), selected(c.uid)))),
        btn(ui.cards.size ? `Take back ${tally(ui.cards.size, "card")}` : "Take back none", () => act(x.id, { type: "pickCards", cards: [...ui.cards] }), { class: "main", disabled: ui.cards.size > q.max })];
      case "units": return spacePicker(v, x.id, q);
      case "choose": return pick(x.id);
    }
  };
  return heroes.map((x) => h("div", { class: "stack" }, h("h3", {}, x.name), body(x)));
}
