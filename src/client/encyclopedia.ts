// A searchable list of the rules, as this game plays them, and of every card in the pack.
import { LINES, TIERS, type Pack, type RuleSet, type Timing } from "../engine/types";
import { FACE_NAME, LINE_NAME, cap, tally } from "../engine/rules";
import { h } from "./dom";
import { sideName } from "./view";

interface Entry { group: string; title: string; text: string; also?: string }

function rules(p: Pack, r: RuleSet): Entry[] {
  const A = sideName(p, "alliance"), E = sideName(p, "enemy"), half = tally(r.fireSpaces, "space");
  const faces = Object.entries(r.battleDie.reduce<Record<string, number>>((n, f) => ({ ...n, [f]: (n[f] ?? 0) + 1 }), {})).map(([f, n]) => `${n} ${FACE_NAME[f as "hit"]}`).join(", ");
  const e = (group: string, title: string, text: string, also = ""): Entry => ({ group, title, text, also });
  return [
    e("A turn", "Order of a turn", "Each hero's turn has four steps: draw an event card, take actions, rest, then fight the battle the event card calls for. When every hero has had a turn, a new round starts.", "phase round sequence"),
    e("A turn", "Event cards", "The hero whose turn it is draws one card and follows it. The card also says how the turn ends: an all-out battle, a skirmish, no battle, or another event card drawn right away.", "draw phase"),
    e("A turn", "Actions", `A hero gets ${tally(r.actionsPerTurn, "action")} each turn. Actions pay for moving, conflicts, encounters, trading equipment, putting out fires, and cards and powers marked as an action. Unused actions become extra rests.`, "action points spend"),
    e("A turn", "Resting", `After their actions, a hero can rest once, plus once for each unused action. Each rest removes up to ${r.respiteAmount} stress or takes back up to ${tally(r.respiteAmount, "used ability card")}. A hero can't rest on a tile with a champion, or on a battle tile where the ${E} has units.`, "respite heal recover"),
    e("A turn", "Key moments", "Some event cards move the key moment track forward. Each scenario decides what happens at each step. When such a turn ends, the used event cards are shuffled back into the deck.", "track reshuffle"),
    e("Moving", "Moving", "One action moves a hero along one path to a connected tile, or any distance along connected roads.", "movement walk road path"),
    e("Moving", "Stop tiles", `A hero who enters a tile marked Stop can't move again that turn by using actions. A flank taken by the ${E} also becomes a stop tile.`, "movement end"),
    e("Moving", "Blocked paths", `A path marked with an X touches the ${E} half of a battle tile. Heroes can't leave the flank that way.`, "x crossing"),
    e("Moving", "Leaving a champion", `Leaving a tile costs ${r.championLeaveStress} stress for each champion on it.`, "move stress"),
    e("Moving", "Wilderness", "This mark does nothing by itself. Some cards and powers work only on wilderness tiles.", "tile"),
    e("Heroes", "Stress", `In this battle, a hero can hold ${r.maxStress} stress. Each point beyond that costs one ability card from their hand for the rest of the battle. If they have no card left to lose, the battle is lost.`, "health damage wounds overwhelmed defeat"),
    e("Heroes", "Ability cards", "Play an ability card for its printed effect, use it to pay for a class power, or spend it to help with a conflict or encounter of the same ability. It then goes to your used cards.", "strength dexterity constitution intelligence wisdom charisma hand"),
    e("Heroes", "Used and removed cards", "Used ability cards can come back when you rest. Cards lost to stress, or to a power that says to remove a card, are gone for the rest of the battle.", "discard lose recover"),
    e("Heroes", "Class powers", "Using a power takes one ability card of its type, which then goes to your used cards. The power says when it can be used. You can use the same power again whenever you have another matching card.", "abilities class"),
    e("Heroes", "Mastered abilities", "Encounters that use an ability you've mastered cost 1 action less, and conflicts need 1 hit less. This needs no card. Costs and hits needed never go below 1.", "mastery discount cheaper"),
    e("Heroes", "Equipment", `Equipment is used up when played. Giving a card to a hero on your tile, or taking one from them, costs 1 action. Beating a champion by more hits than needed earns one.`, "items trade give gear"),
    e("Heroes", "Honor cards", "Medals and Reputation cards belong to the whole team. Any hero can use one like an ability card. Each works once per battle, and resting doesn't bring it back.", "medal reputation"),
    e("Heroes", "Tiers", "Heroes are Recruit, Veteran or Legendary, as the scenario says. Higher tiers keep everything from the lower ones and add ability cards, powers, mastered abilities, unit cards and room for stress.", "level recruit veteran legendary"),
    e("Tiles", "Encounters", "Pay the encounter's cost in actions and it works, with no roll. Each matching ability card you spend lowers the cost by 1. A hero can use each encounter once per turn. A champion on the tile blocks it.", "tile power"),
    e("Tiles", "Objectives", "Scenario tasks. Some cost actions, like an encounter, and some are conflicts. Most can be done once per battle.", "goal task"),
    e("Tiles", "Conflicts", "Spend 1 action to roll 1 die. Each extra action, and each matching ability card, adds another die. Get at least as many hits as the difficulty to succeed. If you fail, you can spend actions to try again. Each Woe gives you 1 stress, even if you succeed.", "fight roll difficulty check"),
    e("Tiles", "Champions", "Fight a champion on your tile with a conflict using its ability. While one is there, it blocks encounters and resting. Beating it with more hits than needed also earns an equipment card.", "vile monster boss defeat"),
    e("Tiles", "War engines", "A war engine acts when an event card says so. If a champion is on its tile, it is crewed and uses its crewed effect. If not, a random champion usually arrives there instead.", "crewed siege"),
    e("Dice", "Battle dice", `Each die has these sides: ${faces}. A double hit counts as 2 hits.`, "faces blank miss hit"),
    e("Dice", "Woe", "In a conflict, each Woe gives the hero 1 stress. On a unit card, each Woe is normally 1 hit on the attacker's own line, unless the card says otherwise.", "dice skull"),
    e("Dice", "Changing a roll", "After a roll, heroes on that tile can play cards and powers that add, reroll or ignore dice.", "reroll respond"),
    e("Battles", "All-out battles", "Ready commanders act first if the event card includes them, enemies before allies. Then the Infantry, Missile and Mounted lines fight, in that order.", "battle order"),
    e("Battles", "Skirmishes", "One die picks the single line that fights. On half of its sides, the commanders act too.", "skirmish die"),
    e("Battles", "Where battles happen", "Battles are fought on the active flank unless a card names another one.", "active flank"),
    e("Battles", "Combat strength", "A line's units, ready and shaken, plus its tactic tokens. A line with no units has no strength.", "power total number"),
    e("Battles", "Who attacks", `Compare the two lines. The stronger side attacks, and the ${E} wins ties. The attacker reveals one unit card from that line's deck and follows it.`, "attacker tie unit card"),
    e("Battles", "Tactic tokens", r.tacticTokens === "spent" ? "Each one adds 1 combat strength to its line. Tokens stay for the whole battle, through every unit card it reveals. When the battle ends, lines that fought lose the tokens they fought with. Other lines keep theirs." : "Each one adds 1 combat strength to its line. In this scenario, tokens stay after a battle.", "token strength"),
    e("Battles", "Hits on a line", "Each hit does one thing: it removes a barricade if there is one, otherwise shakes a ready unit, otherwise removes a shaken unit.", "damage apply order"),
    ...(r.heroesAbsorb === false ? [] : [e("Battles", "Absorbing hits", `When hits would strike ${A} units on a hero's tile in battle, heroes there can take any of them instead. Each hit absorbed is 1 stress.`, "absorb stress protect")]),
    e("Units", "Ready and shaken units", "Filled units are ready and hollow ones are shaken. Shaken units still count for combat strength, but another hit removes them. Refreshing a unit makes it ready again.", "refresh shake"),
    e("Units", "Placing units", `Each line has ${tally(r.lineCapacity, "space")}. When units arrive, their own side picks the spaces. Units that don't fit are lost.`, "add reinforcement space"),
    e("Units", "Barricades", "A barricade protects one unit. It takes a hit before any unit does, and effects that shake units skip the unit behind it.", "token protect"),
    e("Units", "Fire", `A fire covers ${half}, which is half of a full line. Units there are removed, and the spaces can't be used until it's out. A hero on the tile can put out a fire for 1 action.`, "burn token"),
    e("Units", "Commanders", "A ready commander uses its power in battles that include commanders. A shaken one doesn't act. Heroes can refresh an allied commander as an encounter, for the cost shown on it.", "leader refresh shaken"),
    e("Flanks", "Losing a flank", `At the end of a turn's battle, a flank falls once one side has no ready units there. The other side takes it. If neither side has any, the ${E} does. Its commanders stop mattering.`, "control win capture fallen"),
    e("Flanks", "After a flank falls", `The flank token moves to an adjacent flank, along with up to ${tally(r.advanceUnits ?? 1, "unit")} of each type from the winning side. If the fallen flank was active, the new one becomes active.`, "advance move"),
    e("Flanks", "Winning and losing", "Each scenario sets its own goal. If every flank is decided before then, and the scenario says nothing else, the side holding more flanks wins. An equal split is a hold.", "victory defeat end hold"),
    e("Flanks", "After a defeat", "In the next battle, the team starts with 2 equipment cards and 2 extra tactic tokens, if the host ticks the box in the lobby.", "lost last battle help"),
    e("Flanks", "Enemy choices", `The ${E} player decides for their side's cards and commanders. If nobody plays that side, the player whose turn it is decides.`, "opponent"),
  ];
}

const WHEN: Partial<Record<Timing, string>> = { action: "Costs 1 action", free: "On your turn, no action needed", afterDice: "After dice are rolled", battleStart: "At the start of a battle", unitCard: "When a unit card is revealed", turnStart: "Before the event card", championDefeated: "After you defeat a champion", absorbed: "After you absorb hits", heroMoved: "After a hero moves to a battle tile" };
function cards(p: Pack): Entry[] {
  const no = (x: { index?: string | number }) => (x.index ? ` ${x.index}` : "");
  const tier = (t?: string) => cap(t ?? "recruit");
  return [
    ...p.abilityCards.map((c) => ({ group: "Ability cards", title: c.name, text: `${c.text} ${WHEN[c.timing] ?? ""}.` })),
    ...p.classes.flatMap((c) => TIERS.flatMap((t) => (t === "recruit" ? c.powers : c[t]?.powers ?? []).map((w) => ({ group: `${c.name} powers`, title: w.name, text: `${w.text} ${w.ability.toUpperCase()}, ${tier(t)}. ${WHEN[w.timing] ?? ""}.` })))),
    ...p.equipment.map((c) => ({ group: "Equipment", title: c.name, text: `${c.text} ${WHEN[c.timing] ?? ""}.` })),
    ...(p.honor ?? []).map((c) => ({ group: "Honor cards", title: c.name, text: `${c.text} ${c.ability.toUpperCase()}.` })),
    ...p.champions.map((c) => ({ group: "Champions", title: c.name, text: `${c.ability.toUpperCase()} conflict, difficulty ${c.difficulty}.` })),
    ...p.commanders.map((c) => ({ group: "Commanders", title: c.name, text: `${sideName(p, c.side)}, ${tier(c.tier)}. ${c.text}`, also: no(c) })),
    ...(p.warEngines ?? []).map((c) => ({ group: "War engines", title: c.name, text: c.text, also: no(c) })),
    ...LINES.flatMap((l) => p.unitCards.filter((c) => c.line === l).map((c) => ({ group: `${LINE_NAME[l]} unit cards`, title: c.name ?? `${sideName(p, c.side)} ${LINE_NAME[l]}`, text: `${c.text} ${sideName(p, c.side)}, ${tier(c.tier)}.` }))),
    ...p.events.map((c) => ({ group: "Event cards", title: `${c.index ? `${c.index}. ` : ""}${c.name}`, text: c.text })),
  ];
}

const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/** Entries that hold every word searched for, with title matches first. */
export function search(list: Entry[], query: string): Entry[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  const score = (e: Entry) => { const t = plain(e.title), all = plain(`${e.title} ${e.group} ${e.also ?? ""} ${e.text}`); return !words.every((w) => all.includes(w)) ? 0 : t.startsWith(words[0]) ? 4 : words.every((w) => t.includes(w)) ? 3 : words.some((w) => t.includes(w)) ? 2 : 1; };
  return list.map((e) => ({ e, n: score(e) })).filter((x) => x.n).sort((a, b) => b.n - a.n).map((x) => x.e);
}
function marked(s: string, query: string) {
  const words = query.trim().split(/\s+/).filter((w) => w.length > 1).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return words.length ? s.split(new RegExp(`(${words.join("|")})`, "gi")).map((x, i) => (i % 2 ? h("mark", {}, x) : x)) : s;
}

let query = "", show: "Rules" | "Cards" = "Rules";
/** Opens the encyclopedia over whatever is on screen. */
export function openRules(p: Pack, r: RuleSet) {
  document.querySelector("dialog.rules")?.remove();
  const all = { Rules: rules(p, r), Cards: cards(p) }, out = h("div", { class: "entries", tabindex: 0, "aria-live": "polite" }), tabs = h("div", { class: "row tight", role: "group", "aria-label": "What to show" });
  const list = (es: Entry[], grouped: boolean) => es.map((x, i) => [grouped && x.group !== es[i - 1]?.group && h("h3", {}, x.group), h("div", { class: "entry-text" }, h("strong", {}, marked(x.title, query)), !grouped && h("span", { class: "small muted" }, ` ${x.group}`), h("p", {}, marked(x.text, query)))]);
  const draw = () => {
    const found = { Rules: search(all.Rules, query), Cards: search(all.Cards, query) };
    tabs.replaceChildren(...(["Rules", "Cards"] as const).map((k) => h("button", { type: "button", class: `tiny${k === show ? " on" : ""}`, "aria-pressed": String(k === show), onclick: () => { show = k; draw(); } }, `${k} (${found[k].length})`)));
    const other = show === "Rules" ? "Cards" : "Rules", es = found[show];
    out.replaceChildren(...[es.length ? list(es, !query.trim()) : h("p", { class: "muted" }, found[other].length ? `Nothing in ${show}, but there are results in ${other}.` : `Nothing matches "${query.trim()}".`)].flat(4).filter((x): x is HTMLElement => x instanceof Node));
    out.scrollTop = 0;
  };
  const box = h("input", { type: "search", placeholder: "Search rules and cards", "aria-label": "Search rules and cards", value: query, oninput: (e: Event) => { query = (e.target as HTMLInputElement).value; draw(); } }) as HTMLInputElement;
  const dialog = h("dialog", { class: "rules", "aria-label": "Rules" }, h("div", { class: "rules-head" }, h("h2", {}, "Rules"), h("button", { type: "button", onclick: () => dialog.close() }, "Close")), box, tabs, out) as HTMLDialogElement;
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  draw(); dialog.showModal(); box.focus(); box.select();
}
/** For tests: everything the encyclopedia holds. */
export const entries = (p: Pack, r: RuleSet) => [...rules(p, r), ...cards(p)];
