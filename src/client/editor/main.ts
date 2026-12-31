// The scenario editor: tabs for each part of a pack, a live problem list, and test play.
import { LINES, SIDES, TIERS, type Pack, type ScenarioDef, type TierCard } from "../../engine/types";
import { DEFAULT_RULES, LINE_NAME, MAX_KEY_MOMENT, blankTier, cap, classAt, rulesFor, startTiles, unitDeck, words } from "../../engine/rules";
import { MAX_PACK_BYTES } from "../../protocol";
import { h, type Child } from "../dom";
import { cardText, choices, condition, effectList, say, sayCond, sideName, useOf } from "./effects";
import { btn, check, clearWatchers, fields, live, many, num, pick, refresh, resetKeys, rowTools, section, select, text, watch, type Obj } from "./fields";
import { mapTab, setStarts } from "./map";
import { upgrade } from "../../engine/migrate";
import { addCards } from "../../engine/merge";
import { PLAY_KEY } from "../keys";
import { TABS, canRedo, canUndo, commit, demoPack, goBack, goForward, hasPlaceholders, load, newId, onChange, render, replacePack, scenario, store, toast, type Tab } from "./store";

const app = document.getElementById("app")!;

// ---------- Lists with a form beside them ----------
interface ListOpts { key: string; items: Obj[]; what: string; title: (x: Obj) => string; sub?: (x: Obj) => string; show?: (x: Obj) => boolean; make: () => Obj; form: (x: Obj) => Child; above?: Child; ordered?: boolean; cls?: (x: Obj) => string }
/** Every place a value is mentioned, so nothing in use gets deleted. */
function uses(id: string): string[] {
  const found: string[] = [];
  const walk = (v: unknown, at: string, k: string) => {
    if (v === id && !["id", "name", "text", "label", "prompt", "intro", "goal", "flag"].includes(k)) found.push(at);
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${at}[${i}]`, k));
    else if (v && typeof v === "object") for (const [kk, x] of Object.entries(v)) walk(x, at ? `${at}.${kk}` : kk, kk);
  };
  walk(store.pack, "", "");
  return [...new Set(found.map((x) => place(x).where))];
}
function manage(o: ListOpts): HTMLElement {
  const shown = o.items.filter((x) => !o.show || o.show(x)).sort(o.ordered ? () => 0 : byIndex), at = o.items[store.sel[o.key] ?? 0], cur = at && shown.includes(at) ? at : shown[0];
  const choose = (x: Obj) => { store.sel[o.key] = o.items.indexOf(x); };
  const remove = () => {
    const where = cur.id ? uses(cur.id) : [];
    if (where.length) return toast(`"${o.title(cur)}" is still used by: ${where.slice(0, 5).join(", ")}${where.length > 5 ? ` and ${where.length - 5} more` : ""}. Remove it there first.`, 9000);
    o.items.splice(o.items.indexOf(cur), 1); store.sel[o.key] = 0; commit();
  };
  return h("div", { class: "manage" },
    h("div", { class: "list" }, o.above, h("div", { class: "entries" }, shown.map((x) => btn([live(() => o.title(x) || "Untitled"), o.sub && live(() => o.sub!(x), "hint")], () => { choose(x); render(); }, { class: `entry ${o.cls?.(x) ?? ""}${x === cur ? " on" : ""}`, "aria-pressed": String(x === cur) }))),
      btn(`Add ${o.what}`, () => { const x = o.make(); o.items.push(x); choose(x); commit(); }, { class: "main" })),
    h("div", { class: "panel detail-form" }, cur ? [h("div", { class: "nest-head" }, h("h2", {}, live(() => o.title(cur) || "Untitled")), h("div", { class: "tools" },
      o.ordered && o.items.length > 1 ? rowTools(o.items, o.items.indexOf(cur), o.what) : [btn("Duplicate", () => { const x = structuredClone(cur); if (x.id) { x.id = newId(x.id, o.items); if (x.name) x.name += " copy"; } o.items.splice(o.items.indexOf(cur) + 1, 0, x); choose(x); commit(); }, { class: "tiny" }), btn("Delete", remove, { class: "tiny" })])), o.form(cur)]
      : h("p", { class: "muted" }, `Nothing here yet. Add ${o.what} to begin.`)));
}

const indexed = (x: Obj) => (x.index ? `${x.index}. ${x.name}` : x.name);
const indexField = (x: Obj) => text(x, "index", "Number on the card", { optional: true });
/** Lists are shown in the order of the numbers on the cards. */
const byIndex = (a: Obj, b: Obj) => Number(/\d+/.exec(a.index ?? "")?.[0] ?? 999) - Number(/\d+/.exec(b.index ?? "")?.[0] ?? 999);

// ---------- Tabs ----------
function scenarioTab(): Child {
  const sc = scenario(), p = store.pack, r = (sc.rules ?? {}) as Obj, now = rulesFor(p, { ...sc, rules: {} } as ScenarioDef);
  // Rules are stored only where they differ from the defaults.
  const keep = () => { if (Object.keys(r).length) sc.rules = r; else delete sc.rules; };
  const rule = (k: keyof typeof DEFAULT_RULES, label: string, lo: number, hi: number, hint?: string) => { const f = num(r, k, label, lo, hi, { optional: true, placeholder: String(now[k]), hint }); f.querySelector("input")!.addEventListener("input", keep); return f; };
  const names = (p.sideNames ??= { alliance: "Alliance", enemy: "Enemy" });
  return h("div", { class: "columns" },
    h("div", { class: "panel stack" }, h("h2", {}, "Scenario"), fields(text(sc, "name", "Name"), text(sc, "goal", "Goal, shown to players during the game", { long: true, optional: true }), text(sc, "intro", "Introduction, shown in the lobby", { long: true })),
      section("Starting tiles", "With more than one, each player picks where their hero starts.", many(startTiles(sc), choices.tile(), (v) => { if (v.length) setStarts(v as string[]); else toast("Heroes need at least one starting tile."); })),
      fields(pick(sc, "activeFlank", "First active flank", choices.battleTile())),
      section("Honor cards", "Shared by the team. The ones earned in earlier battles are added by the host in the lobby.", fields(pick(sc, "reputation", "Earned for a win or a hold", choices.honor(), { none: "None" })), !!p.honor?.length && h("details", {}, h("summary", { class: "plain" }, live(() => `Also in play from the start (${sc.honor?.length ?? 0})`)), many(sc.honor ?? [], choices.honor(), (v) => { if (v.length) sc.honor = v as string[]; else delete sc.honor; })))),
    h("div", { class: "panel stack" }, h("h2", {}, "Player status"),
      fields(pick(sc, "tier", "Tier", choices.tier(), { hint: "Heroes get the class cards of this tier and every tier below it." })),
      h("table", { class: "tiers" }, h("thead", {}, h("tr", {}, ["Tier", "Stress limit", "Ability cards", "Powers", "Unit cards"].map((x) => h("th", {}, x)))), h("tbody", {}, TIERS.map((t) => {
        const ks = p.classes.map((c) => classAt(p, t, c.id)), range = (xs: number[]) => { const a = Math.min(...xs), b = Math.max(...xs); return a === b ? String(a) : `${a} to ${b}`; }, at = { ...sc, tier: t };
        return h("tr", { class: (sc.tier ?? "recruit") === t ? "on" : "" }, h("th", { scope: "row" }, cap(t)), h("td", {}, rulesFor(p, at).maxStress), h("td", {}, range(ks.map((c) => c.hand.length))), h("td", {}, range(ks.map((c) => c.powers.length))), h("td", {}, SIDES.reduce((n, s) => n + LINES.reduce((m, l) => m + unitDeck(p, at, s, l).reduce((q, u) => q + u.count, 0), 0), 0)));
      }))),
      h("p", { class: "hint" }, "Set each tier's cards and powers under Classes."),
      blankTier(p, sc.tier) && h("p", { class: "note" }, `No class in this pack gains powers at ${cap(sc.tier!)} tier. The demo pack leaves those blank. Use "Add cards" above to bring in a card file, or fill them in under Classes.`),
      h("h3", {}, "Overrides for this scenario"), h("p", { class: "hint" }, "Leave a box empty to use the normal value."),
      fields(rule("maxStress", "Stress limit", 1, 30), rule("actionsPerTurn", "Actions per turn", 1, 20), rule("respiteAmount", "Stress or cards per rest", 0, 10), rule("minHeroes", "Fewest heroes", 1, 8), rule("maxHeroes", "Most heroes", 1, 8), rule("advanceUnits", "Units per line that move on when a flank falls", 0, 3), rule("startingTactics", "Tactic tokens at setup", 0, 20), rule("championLeaveStress", "Stress to leave a champion", 0, 10), rule("lineCapacity", "Spaces per line", 1, 20))),
    h("div", { class: "panel stack" }, h("h2", {}, "Whole pack"), h("p", { class: "hint" }, "A pack holds your scenarios and every card they share."), fields(text(p, "name", "Pack name"), text(names, "alliance", "Name of the heroes' side"), text(names, "enemy", "Name of the enemy side"))));
}
function goalsTab(): Child {
  const sc = scenario();
  sc.triggers ??= []; sc.outcomes ??= []; sc.special ??= [];
  return h("div", { class: "columns two" },
    h("div", { class: "panel stack" }, h("h2", {}, "As soon as something happens"), h("p", { class: "hint" }, "Each of these happens once, the moment its condition is true. Use them for goals that end the scenario early, or for surprises."),
      sc.triggers.map((t, i) => h("div", { class: "nest" }, h("div", { class: "nest-head" }, live(() => `When ${sayCond(t.when)}`, "strong"), rowTools(sc.triggers!, i, "goal")), condition(t, "when"), effectList(t.effects))),
      h("div", { class: "row" }, btn("Add a way to win", () => { sc.triggers!.push({ when: { flag: "progress", gte: 3 }, effects: [{ do: "end", result: "win", text: "The goal is complete." }] }); commit(); }), btn("Add a way to lose", () => { sc.triggers!.push({ when: { controlled: "enemy", gte: 1 }, effects: [{ do: "end", result: "loss", text: "The enemy has broken through." }] }); commit(); }), btn("Add something else", () => { sc.triggers!.push({ when: { keyMoment: 1 }, effects: [] }); commit(); }))),
    h("div", { class: "stack" },
      h("div", { class: "panel stack" }, h("h2", {}, "When every flank is decided"), h("p", { class: "hint" }, "Checked from top to bottom, and the first match decides. If none match, whoever holds more flanks wins, and equal is a hold."),
        sc.outcomes.map((o, i) => h("div", { class: "nest" }, h("div", { class: "nest-head" }, live(() => `${cap(o.result)} if ${sayCond(o.when)}`, "strong"), rowTools(sc.outcomes!, i, "outcome")), condition(o, "when"), fields(pick(o, "result", "Result", choices.result()), text(o, "text", "What players read", { wide: true })))),
        btn("Add an outcome", () => { sc.outcomes!.push({ when: { controlled: "alliance", gte: 2 }, result: "win", text: "The line holds." }); commit(); })),
      h("div", { class: "panel stack" }, h("h2", {}, "Special rules"), h("p", { class: "hint" }, "Unit cards can say \"follow this scenario's special rule\". Define what that means here."),
        sc.special.map((x, i) => h("div", { class: "nest" }, h("div", { class: "nest-head" }, live(() => words(x.id), "strong"), rowTools(sc.special!, i, "rule")), fields(text(x, "id", "Rule name, as used on the card", { id: true }), cardText(x, () => x.effects)), effectList(x.effects, { fight: true }))),
        btn("Add a special rule", () => { sc.special!.push({ id: newId("special-rule", sc.special!), text: "", effects: [] }); commit(); }))));
}
function momentsTab(): Child {
  const sc = scenario(), list = sc.keyMoments, at = Math.min(store.sel.moment ?? 1, MAX_KEY_MOMENT), cur = list[at - 1];
  return h("div", { class: "stack" },
    h("div", { class: "track big" }, h("span", { class: "track-name" }, "Key moment"), h("span", { class: "spot past" }, h("span", {}, 0)), Array.from({ length: MAX_KEY_MOMENT }, (_, i) => btn(h("span", {}, i + 1), () => { store.sel.moment = i + 1; render(); }, { class: `spot${i + 1 === at ? " now" : i < list.length ? " past" : ""}`, "aria-label": `Key moment ${i + 1}${i < list.length ? "" : ", empty"}`, "aria-pressed": String(i + 1 === at) }))),
    h("div", { class: "panel stack" }, h("h2", {}, `Key moment ${at}`), cur ? [fields(cardText(cur, () => cur.effects)), effectList(cur.effects), at === list.length && btn("Clear this key moment", () => { list.pop(); commit(); }, { class: "tiny" })]
      : [h("p", { class: "muted" }, "Nothing here yet."), btn(`Fill in key moment ${at}`, () => { while (list.length < at) list.push({ text: list.length + 1 < at ? "Nothing happens." : "", effects: [] }); commit(); }, { class: "main" })]),
    h("p", { class: "hint" }, `The scenario ends after the last key moment you fill in. Key moments advance when an event card says so. This scenario's deck has ${sc.events.reduce((n, e) => n + (store.pack.events.find((x) => x.id === e.event)?.keyMoment ? e.count : 0), 0)} such cards.`));
}
const BATTLES = [["skirmish", "A skirmish"], ["all-out", "An all-out battle"], ["none", "No battle"], ["draw-again", "Reveals another event"]] as const;
function eventsTab(): Child {
  const sc = scenario(), p = store.pack, count = (id: string) => sc.events.find((e) => e.event === id)?.count ?? 0;
  return manage({ key: "event", items: p.events, what: "an event", title: indexed, sub: (x) => `${count(x.id) ? `${count(x.id)} in this deck` : "Not in this deck"}${x.keyMoment ? ", key moment" : ""}`, cls: (x) => (count(x.id) ? "" : "faded"),
    above: [h("p", { class: "hint" }, `This scenario's deck has ${sc.events.reduce((n, e) => n + e.count, 0)} cards. Events are shared by all scenarios in the pack.`),
      p.events.some((e) => e.index) && h("label", { class: "field" }, h("span", {}, "Set the deck by card number"), h("input", { "data-key": "deck-numbers", placeholder: "1-6, 9, 12", value: sc.events.map((e) => p.events.find((x) => x.id === e.event)?.index).filter(Boolean).sort((a, b) => Number(a) - Number(b)).join(", "), onchange: (e: Event) => {
        const want = new Set((e.target as HTMLInputElement).value.split(/[,;\s]+/).filter(Boolean).flatMap((x) => { const m = /^(\d+)[-–](\d+)$/.exec(x); return m ? Array.from({ length: Math.min(200, Math.max(0, Number(m[2]) - Number(m[1]) + 1)) }, (_, i) => String(Number(m[1]) + i)) : [x]; }));
        const missing = [...want].filter((n) => !p.events.some((x) => x.index === n));
        sc.events = [...p.events.filter((x) => x.index && want.has(x.index)).map((x) => ({ event: x.id, count: 1 })), ...sc.events.filter((k) => !p.events.find((x) => x.id === k.event)?.index)];
        commit();
        if (missing.length) toast(`There is no event numbered ${missing.join(", ")}.`);
      } }), h("span", { class: "hint" }, "One copy of each. This replaces the numbered cards in the deck."))],
    make: () => { const x = { id: newId("event", p.events), name: "New event", text: "", now: [], battle: "skirmish" }; sc.events.push({ event: x.id, count: 1 }); return x; },
    form: (x) => {
      const deck: Obj = { count: count(x.id) }, f = num(deck, "count", "Copies in this scenario's deck", 0, 20, { zero: true });
      f.querySelector("input")!.addEventListener("input", () => { sc.events = sc.events.filter((e) => e.event !== x.id); if (deck.count) sc.events.push({ event: x.id, count: deck.count }); });
      return [fields(text(x, "name", "Name"), indexField(x), f, pick(x, "battle", "The turn ends with", [...BATTLES]), cardText(x, () => x.now)), h("div", { class: "checks" }, check(x, "keyMoment", "Advances the key moment"), check(x, "remove", "Leaves the game once used"), x.battle === "all-out" && check(x, "noCommanders", "Commanders don't use their powers"), x.battle === "skirmish" && check(x, "pickFace", "A hero on the active flank may set the skirmish die")), section("Right now", "What happens when this card is drawn.", effectList(x.now)),
        x.battle !== "draw-again" && section("Battle phase", null, fields(pick(x, "battleAt", "Fight at", choices.where(), { none: "The active flank" })), h("h4", {}, "Before the battle"), effectList(x.before ?? [], {}, (xs) => { if (xs.length) x.before = xs; else delete x.before; }), h("h4", {}, "After the battle"), effectList(x.after ?? [], {}, (xs) => { if (xs.length) x.after = xs; else delete x.after; }))];
    } });
}
function unitsTab(): Child {
  const p = store.pack, sc = scenario(), f = store.filter, filter = (k: string, label: string, cs: readonly (readonly [unknown, string])[]) => h("label", { class: "field" }, h("span", {}, label), select(f[k] ?? "", [["", "All"], ...cs], (v) => { f[k] = v as string; render(); }));
  return manage({ key: "unit", items: p.unitCards, what: "a unit card", title: (x) => x.name || x.text, sub: (x) => `${sideName(x.side)} ${LINE_NAME[x.line as "missile"]}, ${cap(x.tier)}, ${x.count} ${x.count === 1 ? "copy" : "copies"}${x.scenarios ? ", limited" : ""}`, cls: (x) => `${x.side}-edge`,
    show: (x) => (!f.side || x.side === f.side) && (!f.line || x.line === f.line) && (!f.tier || x.tier === f.tier),
    above: [hasPlaceholders() && h("p", { class: "note" }, "This pack still has the demo's placeholder unit cards. \"Add cards\" above swaps them for the ones in a card file."), h("table", { class: "tiers" }, h("thead", {}, h("tr", {}, h("th", {}, "This scenario's decks"), LINES.map((l) => h("th", {}, cap(l))))), h("tbody", {}, SIDES.map((s) => h("tr", {}, h("th", { scope: "row", class: `${s}-text` }, sideName(s)), LINES.map((l) => h("td", {}, live(() => String(unitDeck(p, sc, s, l).reduce((n, u) => n + u.count, 0))))))))), h("div", { class: "fields" }, filter("side", "Side", choices.side()), filter("line", "Line", choices.line()), filter("tier", "Tier", choices.tier()))],
    make: () => ({ id: newId(`${f.side || "alliance"}-${f.line || "infantry"}`, p.unitCards), side: f.side || "alliance", line: f.line || "infantry", tier: f.tier || sc.tier || "recruit", count: 1, text: "Roll 2 battle dice.", effects: [{ do: "roll", dice: 2, side: f.side === "enemy" ? "alliance" : "enemy", line: f.line || "infantry", where: "here" }] }),
    form: (x) => [fields(text(x, "name", "Name", { optional: true }), pick(x, "side", "Whose card", choices.side()), pick(x, "line", "Line", choices.line()), pick(x, "tier", "Tier", choices.tier()), num(x, "count", "Copies", 1, 20), cardText(x, () => x.effects)), section("Effects", "\"Side\" is whoever is affected, not whose card it is.", effectList(x.effects, { fight: true })),
      p.scenarios.length > 1 && section("Scenarios", "Tick some to use this card only there. With none ticked, every scenario uses it.", many(x.scenarios ?? [], p.scenarios.map((s) => [s.id, s.name] as const), (v) => { if (v.length) x.scenarios = v; else delete x.scenarios; }))] });
}
const commandersTab = () => manage({ key: "commander", items: store.pack.commanders, what: "a commander", title: indexed, sub: (x) => `${sideName(x.side)}, ${cap(x.tier ?? "recruit")}`, cls: (x) => `${x.side}-edge`,
  make: () => ({ id: newId("commander", store.pack.commanders), name: "New commander", side: "enemy", text: "", effects: [] }),
  form: (x) => [fields(text(x, "name", "Name"), indexField(x), pick(x, "tier", "Tier", choices.tier(), { none: "Recruit (default)" }), pick(x, "side", "Side", choices.side(), { then: () => { if (x.side === "alliance") x.refresh ??= { ability: "cha", cost: 3 }; else delete x.refresh; } }), cardText(x, () => x.effects)), section("Power", "Used in battle on this commander's flank. \"This tile\" is that flank.", effectList(x.effects)),
    x.refresh && section("Refreshing", "What a hero on the tile pays to make this commander ready again.", fields(pick(x.refresh, "ability", "Ability", choices.ability()), num(x.refresh, "cost", "Cost in actions", 1, 10))), h("p", { class: "hint" }, "Place commanders by selecting a battle tile on the map.")] });
const championsTab = () => manage({ key: "champion", items: store.pack.champions, what: "a champion", title: (x) => x.name, sub: (x) => `${x.ability.toUpperCase()} ${x.difficulty}`,
  make: () => ({ id: newId("champion", store.pack.champions), name: "New champion", ability: "str", difficulty: 2 }),
  form: (x) => fields(text(x, "name", "Name"), num(x, "difficulty", "Difficulty", 1, 20), pick(x, "ability", "Ability", choices.ability())) });
const enginesTab = () => manage({ key: "engine", items: (store.pack.warEngines ??= []), what: "a war engine", title: indexed, sub: (x) => cap(x.tier ?? "recruit"),
  make: () => ({ id: newId("war-engine", store.pack.warEngines!), name: "New war engine", text: "", crewed: [] }),
  form: (x) => [fields(text(x, "name", "Name"), indexField(x), pick(x, "tier", "Tier", choices.tier(), { none: "Recruit (default)" }),
    h("div", { class: "wide with-button" }, text(x, "text", "What players read", { long: true }), btn("Write it from the effects", () => { x.text = `If crewed: ${say(x.crewed) || "Nothing happens."} If not crewed: ${x.uncrewed ? say(x.uncrewed) || "Nothing happens." : "Add a random champion to this tile."}`; commit(); }, { class: "tiny" }))),
    section("If crewed", "While a vile champion is on its tile.", effectList(x.crewed)), section("If not crewed", null, x.uncrewed ? effectList(x.uncrewed) : h("div", { class: "row" }, h("p", { class: "hint" }, "A random champion arrives, as on the real cards."), btn("Change", () => { x.uncrewed = [{ do: "champion", tile: "here", champion: "random" }]; commit(); }, { class: "tiny" }))), h("p", { class: "hint" }, "War engines act when an event has the effect \"Every war engine acts\". Place them by selecting an adventure tile on the map.")] });

function powerForm(list: Obj[], taken: () => { id: string }[]): Child {
  return [list.map((w, i) => h("details", { class: "nest", open: store.sel[`power-${w.id}`] === 1, ontoggle: (e: Event) => { store.sel[`power-${w.id}`] = (e.target as HTMLDetailsElement).open ? 1 : 0; } }, h("summary", { class: "plain" }, live(() => `${w.name} (${w.ability.toUpperCase()})`)),
    rowTools(list, i, "power"), fields(text(w, "name", "Name"), pick(w, "ability", "Card used", choices.ability()), pick(w, "timing", "When", choices.timing()), pick(w, "only", "Limit", choices.only(), { none: "No limit" }), cardText(w, () => w.effects)), effectList(w.effects, useOf(w.timing)))),
    list.length < 10 && btn("Add a power", () => { const w = { id: newId("power", taken()), name: "New power", ability: "str", timing: "action", text: "", effects: [] }; list.push(w); store.sel[`power-${w.id}`] = 1; commit(); })];
}
function handForm(hand: string[]): Child {
  return h("div", { class: "row" }, hand.map((c, i) => h("span", { class: "row tight" }, select(c, choices.abilityCard(), (v) => { hand[i] = v as string; commit(); }, `Card ${i + 1}`), btn("×", () => { hand.splice(i, 1); commit(); }, { class: "tiny", "aria-label": `Remove card ${i + 1}` }))),
    hand.length < 20 && btn("Add a card", () => { hand.push(store.pack.abilityCards[0].id); commit(); }));
}
const classesTab = () => manage({ key: "class", items: store.pack.classes, what: "a class", title: (x) => x.name, sub: (x) => x.mastered.map((a: string) => a.toUpperCase()).join(" and "),
  make: () => ({ id: newId("class", store.pack.classes), name: "New class", mastered: ["str", "con"], hand: store.pack.abilityCards.slice(0, 4).map((c) => c.id), powers: [], veteran: { hand: [], powers: [] }, legendary: { hand: [], powers: [] } }),
  form: (x) => {
    const all = () => [...x.powers, ...(x.veteran?.powers ?? []), ...(x.legendary?.powers ?? [])];
    const tier = (t: "veteran" | "legendary", n: number) => { const c: TierCard | undefined = x[t]; return section(`${cap(t)} card`, `Added at ${cap(t)} tier. The real cards add 2 ability cards, for ${n} in all.`, c ? [h("h4", {}, "Mastered abilities, added to the ones above"), many(c.mastered ?? [], choices.ability(), (v) => { c.mastered = v as TierCard["mastered"]; }), h("h4", {}, "Ability cards"), handForm(c.hand), h("h4", {}, "Powers"), powerForm(c.powers, all)] : btn(`Add a ${t} card`, () => { x[t] = { hand: [], powers: [] }; commit(); })); };
    return [fields(text(x, "name", "Name")), section("Mastered abilities", "The real classes have 2.", many(x.mastered, choices.ability(), (v) => { x.mastered = v; })), section("Recruit card", "Every hero has this one. The real cards give 4 ability cards and 3 powers.", h("h4", {}, "Ability cards"), handForm(x.hand), h("h4", {}, "Powers"), powerForm(x.powers, all)), tier("veteran", 6), tier("legendary", 8)];
  } });
function cardsTab(): Child {
  const p = store.pack, all = () => [...p.abilityCards, ...p.equipment, ...(p.honor ?? [])], kind = store.filter.cards === "equipment" ? "equipment" : store.filter.cards === "honor" ? "honor" : "ability";
  const swap = (k: string, l: string) => btn(l, () => { store.filter.cards = k; render(); }, { class: kind === k ? "on" : "", "aria-pressed": String(kind === k) });
  const common = (x: Obj) => [fields(text(x, "name", "Name"), kind !== "equipment" && pick(x, "ability", "Ability", choices.ability()), kind === "honor" && pick(x, "kind", "Kind", [["medal", "Medal, chosen after a win"], ["reputation", "Reputation, set by the scenario"]]), pick(x, "timing", "When it can be played", choices.timing()), pick(x, "only", "Limit", choices.only(), { none: "No limit" }), cardText(x, () => x.effects)), section("Effects", null, effectList(x.effects, useOf(x.timing)))];
  const above = h("div", { class: "row" }, swap("ability", "Ability cards"), swap("equipment", "Equipment"), swap("honor", "Honor cards"));
  if (kind === "honor") return manage({ key: "honor", items: (p.honor ??= []), what: "an honor card", above: [above, h("p", { class: "hint" }, "Medals and Reputation cards. They work like ability cards, but the whole team shares them and each works once per battle.")], title: (x) => x.name, sub: (x) => `${cap(x.kind)}, ${x.ability.toUpperCase()}`, form: common,
    make: () => { const like = p.abilityCards[0]; return { id: newId("honor", all()), name: "New honor card", kind: "medal", ability: like.ability, timing: like.timing, text: like.text, effects: structuredClone(like.effects) }; } });
  return kind === "ability"
    ? manage({ key: "ability", items: p.abilityCards, what: "an ability card", above, title: (x) => x.name, sub: (x) => x.ability.toUpperCase(), make: () => ({ id: newId("ability", all()), name: "New ability card", ability: "str", timing: "free", text: "", effects: [] }), form: common })
    : manage({ key: "equipment", items: p.equipment, what: "equipment", above, title: (x) => x.name, sub: (x) => String(choices.timing().find(([t]) => t === x.timing)?.[1] ?? ""), make: () => ({ id: newId("equipment", all()), name: "New equipment", timing: "free", text: "", effects: [] }), form: common });
}
const VIEWS: Record<Tab, () => Child> = { Scenario: scenarioTab, Map: mapTab, Goals: goalsTab, "Key moments": momentsTab, Events: eventsTab, "Unit cards": unitsTab, Commanders: commandersTab, Champions: championsTab, "War engines": enginesTab, Classes: classesTab, Cards: cardsTab };

// ---------- Problems, in plain words ----------
/** Turns a path such as events[2].now[0] into a name and a way to get there. */
function place(at: string): { where: string; go: () => void } {
  const p = store.pack as Obj, open = (tab: Tab, more: () => void = () => {}) => () => { store.tab = tab; more(); store.showProblems = false; render(); };
  const s = /^scenarios\[(\d+)\]/.exec(at);
  if (s) {
    const i = Number(s[1]), sc = p.scenarios[i], rest = at.slice(s[0].length), here = (tab: Tab, more?: () => void) => open(tab, () => { store.scenario = i; more?.(); });
    const t = /^\.tiles\[(\d+)\]/.exec(rest), named = /tile "([^"]+)"/.exec(rest), tile = t ? sc?.tiles[Number(t[1])] : sc?.tiles.find((x: Obj) => x.id === named?.[1]);
    if (tile) return { where: `${tile.name} on the map of ${sc.name}`, go: here("Map", () => { store.tile = tile.id; }) };
    const m = /^\.keyMoments\[(\d+)\]/.exec(rest);
    if (m) return { where: `Key moment ${Number(m[1]) + 1} of ${sc?.name}`, go: here("Key moments", () => { store.sel.moment = Number(m[1]) + 1; }) };
    const tab: Tab = /^\.(triggers|outcomes|special)/.test(rest) ? "Goals" : /^\.events/.test(rest) ? "Events" : /^\.paths/.test(rest) ? "Map" : "Scenario";
    return { where: `${tab} of ${sc?.name ?? "a scenario"}`, go: here(tab) };
  }
  const lists: Record<string, [Tab, string]> = { events: ["Events", "event"], unitCards: ["Unit cards", "unit"], commanders: ["Commanders", "commander"], champions: ["Champions", "champion"], warEngines: ["War engines", "engine"], classes: ["Classes", "class"], abilityCards: ["Cards", "ability"], equipment: ["Cards", "equipment"], honor: ["Cards", "honor"] };
  const l = /^(\w+)(?:\[(\d+)\])?/.exec(at), card = /^card "([^"]+)"/.exec(at);
  if (card) for (const [k, [tab, key]] of Object.entries(lists)) { const i = (p[k] ?? []).findIndex((x: Obj) => x.id === card[1] || (k === "classes" && JSON.stringify(x).includes(`"id":"${card[1]}"`))); if (i >= 0) return { where: p[k][i].name ?? tab, go: open(tab, () => { store.sel[key] = i; if (tab === "Cards") store.filter.cards = key; }) }; }
  if (l && lists[l[1]]) { const [tab, key] = lists[l[1]], x = p[l[1]]?.[Number(l[2])]; return { where: x ? `${tab}: ${x.name ?? x.text}` : tab, go: open(tab, () => { if (l[2]) { store.sel[key] = Number(l[2]); store.filter = tab === "Cards" ? { cards: key } : {}; } }) }; }
  return { where: "This pack", go: open("Scenario") };
}
function problemList(): Child {
  const names = new Map<string, string>();
  JSON.stringify(store.pack, (_, v) => { if (v && typeof v === "object" && v.id && v.name) names.set(v.id, v.name); return v; });
  return h("div", { class: "panel stack problems" }, h("h2", {}, store.problems.length ? "Problems to fix before playing" : "No problems"), store.problems.slice(0, 30).map((x) => {
    const at = x.indexOf(": "), { where, go } = place(x.slice(0, at));
    return h("div", { class: "role" }, h("span", {}, h("strong", {}, `${where}: `), cap(x.slice(at + 2)).replace(/"([a-z][a-z0-9-]*)"/g, (m, id) => (names.has(id) ? `"${names.get(id)}"` : m))), btn("Go there", go, { class: "tiny" }));
  }));
}

// ---------- Files and testing ----------
function exportPack() {
  const a = h("a", { href: URL.createObjectURL(new Blob([JSON.stringify(store.pack, null, 2)], { type: "application/json" })), download: `${newId(store.pack.name, [])}.json` }) as HTMLAnchorElement;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
async function importPack(e: Event, cardsOnly = false) {
  const input = e.target as HTMLInputElement, file = input.files?.[0];
  input.value = ""; // so the same file can be picked again after fixing it
  if (!file) return;
  try {
    const p = upgrade(JSON.parse(await file.text()) as Pack);
    const lists = ["abilityCards", "equipment", "classes", "commanders", "champions", "unitCards", "events", "scenarios"] as const;
    if (!p || lists.some((k) => !Array.isArray(p[k])) || !p.scenarios.length || p.scenarios.some((s) => !Array.isArray(s.tiles) || !Array.isArray(s.paths) || !Array.isArray(s.events) || !Array.isArray(s.keyMoments))) return toast("That file isn't a Warriors of Krynn pack.");
    if (cardsOnly) { replacePack(addCards(store.pack, p, demoPack()), true); return toast(`Added the cards from ${p.name}. Your scenarios are unchanged. Event cards still need adding to each scenario's deck, under Events.`, 12000); }
    replacePack(p); toast(`Opened ${p.name}. Undo brings back what you had.`);
  } catch { toast("That file isn't valid JSON."); }
}
async function play() {
  if (store.problems.length) { store.showProblems = true; render(); return toast("Fix the problems first. Each one links to the right place."); }
  const json = JSON.stringify({ pack: store.pack, scenario: scenario().id });
  if (json.length > MAX_PACK_BYTES) return toast("This pack is over the 500 KB limit. Shorten some texts or split the scenarios into two packs.");
  try {
    localStorage.setItem(PLAY_KEY, json);
    const r = await fetch("/api/rooms", { method: "POST" });
    if (!r.ok) throw new Error();
    location.href = `/#${(await r.json()).code}`;
  } catch { try { localStorage.removeItem(PLAY_KEY); } catch { /* storage off */ } toast("Couldn't create a room. Try again."); }
}
function addScenario(copy: boolean) {
  const p = store.pack, base = scenario(), name = copy ? `${base.name} copy` : "New scenario";
  const units = () => ({ infantry: { ready: 4 }, missile: { ready: 3 }, mounted: { ready: 2 } });
  // A new map has new tiles, so only events that don't name a tile can come along.
  const plain = p.events.filter((e) => !/"tile":"(?!here)/.test(JSON.stringify(e.now)));
  const s: ScenarioDef = copy ? structuredClone(base) : { id: "", name, intro: "", start: "camp", activeFlank: "center",
    tiles: [{ id: "center", name: "Center", kind: "battle", x: 0, y: 0, terrain: "field", battle: { alliance: units(), enemy: units(), commanders: [], neighbors: [] } }, { id: "camp", name: "Command Camp", kind: "adventure", x: 0, y: 0.86, terrain: "field" }],
    paths: [{ a: "center", b: "camp", road: true }], events: plain.map((e) => ({ event: e.id, count: 2 })), keyMoments: [] };
  s.id = newId(name, p.scenarios); s.name = name;
  if (copy) for (const u of p.unitCards) if (u.scenarios?.includes(base.id)) u.scenarios.push(s.id); // its own cards come along
  p.scenarios.push(s); store.scenario = p.scenarios.length - 1; store.tile = null;
  if (!copy) store.tab = "Map";
  commit();
  if (!copy) toast("Added a scenario with one flank and a camp. Events that name tiles on another map were left out of its deck.", 8000);
}

function draw() {
  const focus = (document.activeElement as HTMLElement | null)?.dataset.key, y = document.querySelector(".inspector")?.scrollTop ?? 0;
  clearWatchers(); resetKeys();
  const p = store.pack, count = h("span", {});
  watch(() => { count.textContent = store.problems.length ? `${store.problems.length} problem${store.problems.length === 1 ? "" : "s"}` : "No problems"; });
  app.replaceChildren(h("div", { class: "editor" },
    h("header", { class: "bar-top" }, h("a", { href: "/" }, "Warriors of Krynn"), h("h1", {}, "Scenario editor"),
      h("div", { class: "row" }, select(store.scenario, p.scenarios.map((s, i) => [i, s.name] as const), (i) => { store.scenario = i as number; store.tile = null; render(); }, "Scenario"), btn("New", () => addScenario(false)), btn("Duplicate", () => addScenario(true)),
        p.scenarios.length > 1 && btn("Delete", () => { const id = scenario().id; p.scenarios.splice(store.scenario, 1); for (const u of p.unitCards) if (u.scenarios) { u.scenarios = u.scenarios.filter((x) => x !== id); if (!u.scenarios.length) delete u.scenarios; } store.scenario = 0; store.tile = null; commit(); toast("Scenario deleted. Undo brings it back."); })),
      h("div", { class: "row right" }, undoButton("Undo", goBack, canUndo), undoButton("Redo", goForward, canRedo), btn(count, () => { store.showProblems = !store.showProblems; render(); }, { "aria-expanded": String(store.showProblems) }),
        h("label", { class: "file" }, "Open file", h("input", { type: "file", accept: ".json,application/json", onchange: (e: Event) => importPack(e) })), h("label", { class: "file", title: "Brings in a file's cards and keeps your scenarios" }, "Add cards", h("input", { type: "file", accept: ".json,application/json", "aria-label": "Add cards from a file", onchange: (e: Event) => importPack(e, true) })), btn("Save file", exportPack), btn("Reset to demo", () => { replacePack(demoPack()); toast("Back to the demo pack. Undo brings yours back."); }), btn("Test play", play, { class: "main" }))),
    h("nav", { class: "tabs", "aria-label": "Parts of the pack" }, TABS.map((t) => btn(t, () => { store.tab = t; render(); }, { class: t === store.tab ? "on" : "", "aria-current": t === store.tab ? "page" : undefined }))),
    store.showProblems && problemList(),
    h("main", {}, VIEWS[store.tab]())));
  if (focus) app.querySelector<HTMLElement>(`[data-key="${focus}"]`)?.focus({ preventScroll: true });
  const box = document.querySelector(".inspector"); if (box) box.scrollTop = y;
}
function undoButton(label: string, go: () => void, can: () => boolean) { const b = btn(label, go) as HTMLButtonElement; watch(() => { b.disabled = !can(); }); return b; }
addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || /^(INPUT|TEXTAREA)$/.test((e.target as Element).tagName ?? "")) return;
  if (e.key === "z" && !e.shiftKey) { e.preventDefault(); goBack(); } else if (e.key === "y" || (e.key === "z" && e.shiftKey)) { e.preventDefault(); goForward(); }
});
onChange(draw, refresh);
load();
draw();
