// One panel per hero the player controls: stress, cards and powers as icons, plus that hero's actions on their turn.
import { LINES, SIDES, type Ability, type Action, type Hero } from "../engine/types";
import { LINE_NAME, byId, tally, canRespite, classOf, cardDef, currentHero, playable, reachable, reduced, rests, restsUsed, handOf, commandersOn, test, tileDef, tileOf } from "../engine/rules";
import { btn, toggle } from "./cards";
import { h, type Child } from "./dom";
import { abilityClass, icon } from "./icons";
import { sideName, ui, type View } from "./view";

export const isActing = (v: View, x: Hero) => !v.busy && !v.s.prompt && !v.s.over && x === currentHero(v.s) && v.mine.includes(x);

export function heroPanel(v: View, x: Hero): HTMLElement {
  const { p, s } = v, c = classOf(p, s, x.classId), acting = isActing(v, x), turn = x === currentHero(s);
  const resting = acting && s.turn.phase === "respite";
  const detail = ui.detail?.hero === x.id ? ui.detail : null;
  const look = (kind: "card" | "power", id: string) => { ui.detail = { hero: x.id, kind, id }; };

  const card = (uid: string, id: string, where: "hand" | "equipment" | "discard") => {
    const d = cardDef(p, id), pick = acting && (where === "discard" ? resting : !resting);
    const on = pick ? ui.cards.has(uid) : detail?.id === uid; // on your turn, cards can be selected to play or discard
    return h("button", {
      class: `mini ${where} ${abilityClass(d.ability)}${on ? " on" : ""}`, "data-key": uid, title: `${d.name}: ${d.text}`, "aria-label": `${d.name}${where === "discard" ? ", used" : ""}. ${d.text}`, "aria-pressed": String(on),
      onclick: () => {
        if (on) ui.detail = null; else look("card", uid); // a second click puts the card back
        if (pick) toggle(v, ui.cards, uid); else v.render();
      },
    }, icon(d.ability ?? "equipment", where === "discard" ? 20 : 30), where !== "discard" && h("span", {}, d.ability ? d.ability.toUpperCase() : d.name));
  };

  return h("section", { class: `hero-panel${turn ? " turn" : ""}`, "aria-label": x.name },
    h("div", { class: "hero-head" },
      h("div", {}, h("h2", {}, x.name), h("p", { class: "small muted" }, `${x.name === c.name ? "At" : `${c.name}, at`} ${tileDef(p, s, x.tile).name}`), h("p", { class: "small muted", title: "Encounters that use a mastered ability cost 1 action less, and conflicts need 1 hit less. No card is needed." }, `Mastered: ${c.mastered.map((a) => a.toUpperCase()).join(", ")}`)),
      h("div", { class: "gauge", role: "img", "aria-label": `Stress ${x.stress} of ${s.rules.maxStress}` }, h("span", { class: "small muted" }, "Stress"), Array.from({ length: s.rules.maxStress }, (_, i) => icon("stress", 24, i < x.stress ? "full" : "empty"))),
      turn && s.turn.phase === "action" && h("div", { class: "gauge", role: "img", "aria-label": `${s.turn.actions} actions left` }, h("span", { class: "small muted" }, "Actions"), Array.from({ length: Math.max(s.rules.actionsPerTurn, s.turn.actions) }, (_, i) => h("span", { class: `pip${i < s.turn.actions ? " full" : ""}` })))),
    h("div", { class: "hero-row" },
      h("div", {}, h("h3", {}, "Cards"), h("div", { class: "row" }, x.hand.map((k) => card(k.uid, k.card, "hand")), x.equipment.map((k) => card(k.uid, k.card, "equipment")), !x.hand.length && !x.equipment.length && h("span", { class: "small muted" }, "None in hand"))),
      x.discard.length > 0 && h("div", {}, h("h3", {}, "Used"), h("div", { class: "row" }, x.discard.map((k) => card(k.uid, k.card, "discard")))),
      h("div", {}, h("h3", {}, "Powers"), h("div", { class: "row" }, c.powers.map((w) => {
        const used = x.usedPowers.includes(w.id);
        return h("button", { class: `power ${abilityClass(w.ability)}${used ? " used" : ""}${detail?.id === w.id ? " on" : ""}`, "data-key": `${x.id}-${w.id}`, title: `${w.name}: ${w.text}`, "aria-label": `${w.name}${used ? ", already used" : ""}. ${w.text}`, onclick: () => { if (detail?.id === w.id) ui.detail = null; else look("power", w.id); v.render(); } },
          h("span", { class: "gem" }, icon(w.ability, 26)), h("span", { class: "small" }, w.name));
      })))),
    detail && detailView(v, x, detail, acting && s.turn.phase === "action"),
    acting && h("div", { class: "actions" }, turnActions(v, x)));
}

const WHEN = { action: "Costs 1 action", free: "Free", afterDice: "Response, after dice are rolled", battleStart: "Response, at the start of battle", unitCard: "Response, when a unit card is revealed",
  championDefeated: "Response, after you defeat a champion", absorbed: "Response, after you absorb hits", heroMoved: "Response, after another hero moves onto a battle tile", turnStart: "At the start of any turn, before the event" };
const ONLY = { champion: ", in a conflict with a champion", skirmish: ", in a skirmish", "all-out": ", in an all-out battle" };
/** Cards and powers for the start of a turn can be used by any hero, not just the one whose turn it is. */
const early = (v: View) => !v.busy && !v.s.prompt && !v.s.over && v.s.turn.phase === "event";
function detailView(v: View, x: Hero, d: NonNullable<typeof ui.detail>, canAct: boolean) {
  const { p, s } = v, go = (a: Action) => v.act(x.id, a), cost = (t: string) => (t === "action" ? 1 : 0);
  if (d.kind === "power") {
    const w = byId(classOf(p, s, x.classId).powers, d.id), used = x.usedPowers.includes(w.id);
    const uses = (canAct && (w.timing === "action" || w.timing === "free")) || (w.timing === "turnStart" && early(v)) ? playable(p, s, x, w.timing).powers.filter((k) => k.power === w.id) : [];
    const uid = (uses.find((k) => ui.cards.has(k.uid)) ?? uses[0])?.uid;
    return h("div", { class: "detail" }, h("p", {}, h("strong", {}, `${w.name}. `), w.text), h("p", { class: "small muted" }, `${WHEN[w.timing]}${w.only ? ONLY[w.only] : ""}. Uses a ${w.ability.toUpperCase()} card. ${used ? "Already used." : "Once per scenario."}`),
      uid && btn(`Use ${w.name}`, () => go({ type: "usePower", power: w.id, uid }), { class: "main", disabled: cost(w.timing) > s.turn.actions }));
  }
  const c = [...handOf(s, x), ...x.equipment, ...x.discard].find((k) => k.uid === d.id);
  if (!c) return null;
  const def = cardDef(p, c.card), held = !x.discard.includes(c);
  return h("div", { class: "detail" }, h("p", {}, h("strong", {}, `${def.name}. `), def.text), h("p", { class: "small muted" }, held ? `${WHEN[def.timing]}${def.only ? ONLY[def.only] : ""}.` : "Used. Respite can return it."),
    ((canAct && held && (def.timing === "action" || def.timing === "free")) || (held && def.timing === "turnStart" && early(v))) && btn(`Play ${def.name}`, () => go({ type: "playCard", uid: c.uid }), { class: "main", disabled: cost(def.timing) > s.turn.actions }));
}

function turnActions(v: View, x: Hero): Child {
  const { p, s } = v, go = (a: Action) => v.act(x.id, a);
  if (s.turn.phase === "event") return btn("Draw an event card", () => go({ type: "drawEvent" }), { class: "main", "data-key": "event" });
  if (s.turn.phase === "respite") {
    const n = rests(s), each = s.rules.respiteAmount, cards = [...ui.cards].filter((u) => x.discard.some((c) => c.uid === u));
    const heal = Math.min(Math.max(0, n - restsUsed(s, 0, cards.length)) * each, x.stress), fits = restsUsed(s, heal, cards.length) <= n;
    return [h("p", {}, `You can rest ${n === 1 ? "once" : `${n} times`}${n > 1 ? ", once more for each action left" : ""}. Each time, remove ${each} stress or take back ${tally(each, "used card")}. Select used cards to take back; the rest removes stress.`),
      btn(cards.length || heal ? [cards.length && `Take back ${tally(cards.length, "card")}`, heal && `${cards.length ? "recover" : "Recover"} ${heal} stress`].filter(Boolean).join(" and ") : "Finish without resting", () => go({ type: "respite", stress: heal, cards }), { class: "main", disabled: !fits }),
      s.back === x.id && btn(s.turn.actions > 0 ? `Back to actions (${s.turn.actions} left)` : "Back", () => go({ type: "back" }), { "data-key": "back" })];
  }

  if (ui.ending) return [h("p", {}, "There is no respite on this tile, so ending your actions starts the battle phase. This can't be undone."),
    h("div", { class: "row" }, btn("End actions", () => go({ type: "endActions" }), { class: "main" }), btn("Back", () => { ui.ending = false; v.render(); }, { "data-key": "back" }))];

  // Some powers let a hero use encounters on another tile. Selecting that tile on the board shows them.
  const away = s.turn.remote && ui.tile && ui.tile !== x.tile ? ui.tile : undefined, far = away ?? x.tile;
  const def = tileDef(p, s, x.tile), st = tileOf(s, x.tile), left = s.turn.actions, reach = left > 0 ? reachable(p, s, x.tile) : new Map<string, number>();
  const matching = (a: Ability) => handOf(s, x).filter((c) => ui.cards.has(c.uid) && cardDef(p, c.card).ability === a).map((c) => c.uid);
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  /** Why a cost or difficulty is lower than printed. */
  const why = (a: Ability, base: number, cards = 0) => {
    const mastered = classOf(p, s, x.classId).mastered.includes(a), less = [mastered && `1 for mastering ${a.toUpperCase()}`, cards > 0 && `${cards} for ${cards === 1 ? "a card" : "cards"}`].filter(Boolean);
    return base > 1 && less.length ? ` (${base}, minus ${less.join(" and ")})` : "";
  };
  const fight = (name: string, a: Ability, difficulty: number, objective?: string, champion?: string) => {
    const cards = matching(a), cost = 1 + ui.extra;
    return h("button", { class: `choice ${abilityClass(a)}`, disabled: cost > left, onclick: () => go({ type: "conflict", objective, champion, actions: ui.extra, cards }) }, icon(a, 26),
      h("span", {}, h("strong", {}, `Fight: ${name}`), h("span", { class: "small" }, `Roll ${plural(cost + cards.length, "die").replace("dies", "dice")}, needs ${plural(reduced(p, s, x, a, difficulty), "hit")}${why(a, difficulty)}. ${plural(cost, "action")}${cards.length ? `, ${plural(cards.length, "card")}` : ""}.`)));
  };
  const encounter = (name: string, text: string, a: Ability, base: number, target: "power" | "commander" | "objective", id?: string) => {
    const cards = matching(a), cost = reduced(p, s, x, a, base, cards.length), used = s.turn.encounters?.includes([far, target, id ?? ""].join("/")), foe = tileOf(s, far).champions.length > 0;
    return h("button", { class: `choice ${abilityClass(a)}`, disabled: cost > left || used || foe, onclick: () => go({ type: "encounter", target, id, cards, ...(away ? { tile: away } : {}) }) }, icon(a, 26),
      h("span", {}, h("strong", {}, name), h("span", { class: "small" }, `${text} ${used ? "Already used this turn." : foe ? "Blocked by the champion." : `${plural(cost, "action")}${why(a, base, cards.length)}.`}`)));
  };
  const openAt = (id: string) => (tileDef(p, s, id).objectives ?? []).filter((o) => (o.repeatable || !tileOf(s, id).done.includes(o.id)) && (!o.requires || test(p, s, o.requires, { tile: id, hero: x.id })));
  const open = openAt(x.tile), power = tileDef(p, s, far).power;
  const fights = [...[...new Set(st.champions)].map((id) => { const c = byId(p.champions, id); return fight(c.name, c.ability, c.difficulty, undefined, id); }), ...open.filter((o) => o.kind === "conflict").map((o) => fight(o.name, o.ability, o.difficulty, o.id))];
  const stress = ui.tile ? reach.get(ui.tile) : undefined;
  const mates = s.heroes.filter((o) => o !== x && o.tile === x.tile);
  const trades = mates.flatMap((o) => [...x.equipment.map((c) => btn(`Give ${cardDef(p, c.card).name} to ${o.name}: 1 action`, () => go({ type: "transfer", from: x.id, to: o.id, uid: c.uid }), { disabled: left < 1 })),
        ...o.equipment.map((c) => btn(`Take ${cardDef(p, c.card).name} from ${o.name}: 1 action`, () => go({ type: "transfer", from: o.id, to: x.id, uid: c.uid }), { disabled: left < 1 }))]);

  return [
    stress !== undefined ? btn(`Move to ${tileDef(p, s, ui.tile!).name}: 1 action${stress ? `, ${stress} stress` : ""}`, () => go({ type: "move", to: ui.tile! }), { class: "main", "data-key": "move" }) : reach.size > 0 && h("p", { class: "small muted" }, "To move, click an outlined tile on the board. To use a card or power, click it to read it first."),
    h("div", { class: "choices" }, fights,
      power && encounter(power.name, power.text, power.ability, power.cost, "power"),
      openAt(far).filter((o) => o.kind === "examine").map((o) => encounter(o.name, o.text, o.ability, o.difficulty, "objective", o.id)),
      commandersOn(p, s, far, "alliance").filter((c) => !c.ready).map((c) => { const d = byId(p.commanders, c.id); return d.refresh ? encounter(`Refresh ${d.name}`, "Makes this commander ready again.", d.refresh.ability, d.refresh.cost, "commander", c.id) : null; })),
    fights.length > 0 && h("div", { class: "row small" }, "Extra actions for more dice", btn("-", () => { ui.extra--; v.render(); }, { disabled: ui.extra < 1, "aria-label": "Fewer", "data-key": "less" }), String(ui.extra), btn("+", () => { ui.extra++; v.render(); }, { disabled: ui.extra + 2 > left, "aria-label": "More", "data-key": "more" })),
    s.turn.remote && h("p", { class: "small muted" }, away ? `Showing encounters at ${tileDef(p, s, away).name}.` : "Select another tile on the board to use its encounters from here."),
    s.turn.stopped && h("p", { class: "small muted" }, "This hero stopped here and can't move again this turn."),
    (fights.length > 0 || def.power || open.length > 0) && handOf(s, x).length > 0 && h("p", { class: "small muted" }, `To lower a cost or roll more dice, click matching cards above first${s.honor?.length ? ". Honor cards count too." : "."}`),
    trades.length > 0 && h("details", { class: "small", open: ui.tradeOpen, ontoggle: (e: Event) => { ui.tradeOpen = (e.target as HTMLDetailsElement).open; } }, h("summary", { class: "plain" }, "Trade equipment with heroes on this tile"), h("div", { class: "row" }, trades)),
    h("div", { class: "row" },
      st.lines && SIDES.flatMap((side) => LINES.filter((l) => st.lines![side][l].fire > 0).map((line) => btn(`Put out the fire (${sideName(p, side)} ${LINE_NAME[line]}): 1 action`, () => go({ type: "putOutFire", side, line }), { disabled: left < 1 }))),
      btn(canRespite(s, x) ? "End actions and rest" : "End actions (no respite here)", () => { if (canRespite(s, x)) return go({ type: "endActions" }); ui.ending = true; v.render(); }, { "data-key": "end" })),
  ];
}

/** A short summary of a hero someone else plays. */
export function allyRow(v: View, x: Hero) {
  const { p, s, lobby } = v, c = byId(p.classes, x.classId), seat = lobby.seats.find((k) => k.id === x.id)!;
  const owner = lobby.players.find((k) => k.id === seat.player), asked = seat.request === v.you;
  return h("div", { class: "ally" }, h("div", {}, h("strong", {}, x.name), h("span", { class: "small muted" }, `${x.name === c.name ? " " : ` ${c.name}, `}at ${tileDef(p, s, x.tile).name}. Played by ${owner?.name ?? "nobody"}${owner?.online ? "" : " (offline)"}.`)),
    h("div", { class: "row tight", role: "img", "aria-label": `Stress ${x.stress} of ${s.rules.maxStress}. Hand: ${x.hand.map((k) => cardDef(p, k.card).name).join(", ") || "empty"}` },
      Array.from({ length: s.rules.maxStress }, (_, i) => icon("stress", 16, i < x.stress ? "full" : "empty")), h("span", { class: "gap" }),
      [...x.hand, ...x.equipment].map((k) => { const d = cardDef(p, k.card); return h("span", { class: `chip ${abilityClass(d.ability)}`, title: d.name }, icon(d.ability ?? "equipment", 14)); })),
    btn(asked ? "Asked. Cancel" : owner?.online ? `Ask to play ${x.name}` : `Take over ${x.name}`, () => v.send({ t: asked ? "declineHero" : "requestHero", id: x.id })));
}

/** Honor cards belong to the whole team, so everyone sees them and the acting hero can use them. */
export function honorPanel(v: View) {
  const { p, s } = v, cur = s.heroes[s.turn.index], acting = isActing(v, cur), resting = acting && s.turn.phase === "respite";
  if (!s.honor?.length && !s.honorDiscard?.length) return null;
  const card = (uid: string, id: string, used: boolean) => {
    const d = cardDef(p, id), pick = acting && !used && !resting, on = pick ? ui.cards.has(uid) : ui.detail?.id === uid;
    return h("button", { class: `mini ${used ? "discard" : "hand"} ${abilityClass(d.ability)}${on ? " on" : ""}`, "data-key": uid, title: `${d.name}: ${d.text}`, "aria-label": `${d.name}${used ? ", used" : ""}. ${d.text}`, "aria-pressed": String(on),
      onclick: () => {
        const x = acting ? cur : v.mine[0];
        if (on || !x || used) ui.detail = null; else ui.detail = { hero: x.id, kind: "card", id: uid };
        if (pick) toggle(v, ui.cards, uid); else v.render();
      } }, icon(d.ability ?? "equipment", used ? 20 : 30), !used && h("span", {}, d.ability?.toUpperCase()));
  };
  return h("section", { class: "hero-panel honor", "aria-label": "Honor cards" }, h("div", { class: "hero-head" }, h("div", {}, h("h2", {}, "Honor cards"), h("p", { class: "small muted" }, "Shared by the whole team. Each works once per battle"))),
    h("div", { class: "hero-row" }, h("div", {}, h("div", { class: "row" }, (s.honor ?? []).map((c) => card(c.uid, c.card, false)), !s.honor?.length && h("span", { class: "small muted" }, "All used"))),
      !!s.honorDiscard?.length && h("div", {}, h("h3", {}, "Used"), h("div", { class: "row" }, s.honorDiscard.map((c) => card(c.uid, c.card, true))))));
}
