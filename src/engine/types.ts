// Shared vocabulary. "Pack" types describe content you author; "State" types describe a game in progress.

export const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"] as const;
export type Ability = (typeof ABILITIES)[number];
export const LINES = ["infantry", "missile", "mounted"] as const; // also the all-out battle order
export type Line = (typeof LINES)[number];
export const SIDES = ["alliance", "enemy"] as const;
export type Side = (typeof SIDES)[number];
export const FACES = ["miss", "hit", "double", "woe"] as const;
export type Face = (typeof FACES)[number];
export const TIERS = ["recruit", "veteran", "legendary"] as const; // a scenario's decks hold its own tier and every tier below
export type Tier = (typeof TIERS)[number];
export type Result = "win" | "hold" | "loss";

// ---------- Rules that a pack or scenario may override ----------
export interface RuleSet {
  actionsPerTurn: number;
  maxStress: number;
  minHeroes: number;
  maxHeroes: number;
  lineCapacity: number;
  fireSpaces: number;
  respiteAmount: number; // a leftover action lets a hero rest twice, for double this
  heroesAbsorb: boolean; // heroes on the active flank may take stress in place of hits
  championLeaveStress: number;
  battleDie: Face[];
  skirmishDie: { line: Line; commander: boolean }[];
  tacticTokens: "persist" | "spent"; // spent = lines that fought lose them when the battle ends
  advanceUnits: number; // units of each line that move on with the flank token when their side takes a flank
  startingTactics: number; // tokens the group places on allied lines during setup
}

// ---------- Effects: the building blocks of every card and power ----------
export const FLANKS = ["far-left", "left", "center", "right", "far-right"] as const;
export type Flank = (typeof FLANKS)[number];
/**
 * here = the acting hero's tile, or the tile of the commander, war engine or "at" effect; active = the active flank; all = every open flank;
 * choose = any open flank; neighbor/neighbors = one or all flanks next to "here"; same = the last flank this card touched;
 * wilderness, withHero = a chosen flank of that kind; fewestAllies = the flank with the fewest allied units.
 * flank = whichever tile holds that flank token now; tag = every tile with that tag.
 */
export const WHERES = ["here", "active", "all", "choose", "neighbor", "neighbors", "same", "wilderness", "withHero", "fewestAllies"] as const;
export type Where = (typeof WHERES)[number] | { tile: string } | { flank: Flank } | { tag: string };
/**
 * choose = one line; choose2 = two different lines; any = spread over the lines freely; fewest/most = by units, and a tie is chosen;
 * mostBare = most units without a barricade; attacking = lines where that side would attack; skirmish = the line on a rolled skirmish die; same = the last line touched
 */
export const LINE_REFS = [...LINES, "choose", "choose2", "all", "any", "fewest", "most", "mostReady", "mostShaken", "mostBare", "attacking", "skirmish", "same"] as const;
export type LineRef = (typeof LINE_REFS)[number];
/** self = acting hero; here = all heroes on the source tile; choose = pick any hero; chooseHere = pick a hero on the tile; choose2 = pick two; others2 = pick two other heroes */
export const WHOS = ["self", "here", "all", "choose", "chooseHere", "choose2", "others2"] as const;
export type Who = (typeof WHOS)[number];

/**
 * strengthDifference = how much stronger the attacking line was; attackers = units in the attacking line; heroes = heroes in play; heroesHere = heroes on this tile;
 * stress = the hero's stress; hits = hits of the last roll; absorbed = hits just absorbed; shortfall = how many fewer units this line has than the line facing it; shaken = shaken units in this line
 */
export const COUNTS = ["strengthDifference", "attackers", "heroes", "heroesHere", "stress", "hits", "absorbed", "shortfall", "shaken"] as const;
export type Count = (typeof COUNTS)[number];
export type Amount = number | Count | { of: Count; times?: number; plus?: number } | { flag: string };
export type TokenKind = "tactic" | "barricade" | "fire";
/** Where a champion appears: a tile, "here", a chosen adventure tile next to the active flank or to any flank, or every tile with a tag. */
export type ChampionSpot = string | { tag: string }; // "here", "nearActive" and "nearAny" are special
interface OnLine { side: Side; line: LineRef; where: Where; having?: { min?: number; max?: number } } // having = only lines with this many units

export type Effect =
  // destroy = a unit that takes a hit is removed; pierce = a barricade that absorbs a hit is lost and its unit shaken; single = all hits go to one unit
  | ({ do: "hit"; amount: Amount; destroy?: boolean; pierce?: boolean; single?: boolean } & OnLine)
  // side and line = who receives the hits. A line that must be chosen is chosen after the roll. woe: attacker (default in a fight), none, spread over a side, or removes attackers
  | ({ do: "roll"; dice: Amount; bonus?: number; woe?: "none" | Side | "removes"; as?: "hits" | "removal"; noDoubles?: boolean; destroy?: boolean; pierce?: boolean } & OnLine)
  | ({ do: "addUnits"; amount: Amount; shaken?: boolean } & OnLine)
  | ({ do: "removeUnits"; amount: Amount } & OnLine) // shaken units first, ignoring barricades
  | ({ do: "ignoreShaken" } & OnLine) // shaken units there add no combat strength this battle
  | ({ do: "refreshUnits"; amount: Amount } & OnLine)
  | ({ do: "shakeUnits"; amount: Amount; discount?: boolean } & OnLine) // discount = they add no combat strength this battle
  | ({ do: "token"; token: TokenKind; amount: Amount } & OnLine) // negative removes
  | { do: "removeTokens"; tokens: TokenKind[]; amount: number; where: "here" | "choose" } // up to this many, chosen one at a time
  | { do: "moveTokens"; token: TokenKind; amount: number } // to another line on the hero's tile
  | { do: "at"; where: Where | { champion: string }; effects: Effect[]; times?: number } // runs effects with "here" set to that tile; times = that many different chosen flanks
  | { do: "rollLine" } // rolls the skirmish die once; "same" then means that line
  | { do: "commandPower"; side: Side; where: Where } // a ready commander there uses their power
  | { do: "rollCheck"; dice: Amount; results: { min: number; effects: Effect[] }[] } // the last entry whose minimum the hits reach
  // ---- unit cards and battles
  | { do: "nextCard"; later?: boolean } // reveal another unit card for this line; later = after the current one resolves
  | { do: "pickCard"; from: number } // look at the next cards of this line's deck, resolve one, discard the rest
  | { do: "cancelCard" }
  | { do: "retarget"; line: "choose" | "any" } // the revealed card hits another line, or any units, on the defending side
  | { do: "fightRule"; rule: "woeHits" | "noWoe" | "moreDice" | "destroy"; amount?: number; side?: Side }
  | { do: "battleRule"; rule: "ties" | "attack" | "raise" | "skip" } // the heroes' side wins ties; attacks wherever it has units; gains a shaken unit per enemy removed; no battle
  | { do: "commander"; side: Side; set: "ready" | "shaken"; where: Where }
  | { do: "stress"; who: Who; amount: number } // negative heals
  | { do: "shareHeal"; amount: number } // split between heroes on the tile
  | { do: "returnCards"; who: Who; amount: number; not?: Ability }
  | { do: "removeCard"; ability?: Ability; not?: Ability } // one of the hero's ability cards leaves the game
  | { do: "discardFor"; effects: Effect[]; most?: number } // runs once for each extra card the hero discards
  | { do: "asHero"; effects: Effect[] } // a chosen hero on this tile does these, if one is here
  | { do: "place"; who: "self" | "other"; to: "any" | "battle" | "wilderness" | "wildernessBattle" | "here"; within?: number; bring?: boolean; then?: Effect[] } // other = another hero; bring = one hero on the tile may come along; then = effects at the new tile
  | { do: "remoteEncounter" } // this turn, encounters work on any tile without a champion
  | { do: "succeed"; ability: Ability } // a conflict or encounter of this ability on the hero's tile succeeds at no cost
  | { do: "gainHonor"; amount: number } // honor cards that aren't in play
  | { do: "drawEquipment"; who: Who; amount: number }
  | { do: "pickEquipment"; who: Who; from: number } // draw several, keep one
  | { do: "gainActions"; amount: number }
  | { do: "moveHero"; who: Who; tile: string }
  | { do: "step"; who: Who; amount?: number } // amount = up to this many tiles; the hero moves to an adjacent tile of their choice without spending an action
  | { do: "addDice"; amount: number } // afterDice only
  | { do: "rerollDice"; amount: number } // afterDice only
  | { do: "addHits"; amount: number | "halfStress" } // afterDice only; halfStress = half the hero's stress, rounded up
  | { do: "ignoreDice"; amount: number } // afterDice only: remove chosen dice from the roll
  | { do: "setDice"; amount: number; to: Face[] } // afterDice only
  | { do: "changeDice"; from: Face; to: Face } // afterDice only: every die showing one face
  | { do: "doubleWoe" } // afterDice only
  | { do: "moveSilently"; stops?: boolean } // this turn the hero leaves champions freely and passes stop tiles. With stops, stop tiles still count
  // a champion on the hero's tile, or on any tile; difficulty limits which; stress = the hero takes stress equal to its difficulty
  | { do: "defeatChampion"; champion?: string; anywhere?: boolean; at?: string; difficulty?: number; stress?: boolean }
  | { do: "activeFlank"; where: Where } // a tile that has fallen passes this on to the tile holding its flank token
  | { do: "champion"; tile: ChampionSpot; champion: string | null } // adds one; "random" picks any; null removes all
  | { do: "moveChampion"; champion: string; tile: ChampionSpot }
  | { do: "warEngine"; tile: string; engine: string | null }
  | { do: "warEngines" } // every war engine acts
  | { do: "stopToken"; tile: string; on: boolean }
  | { do: "wilderness"; tile: string; on: boolean; limit?: number } // stop and wilderness replace each other
  | { do: "keepTactics"; side: Side } // that side's tactic tokens survive the rest of this battle
  | { do: "special"; id: string } // runs the current scenario's own rule with this id, if it has one
  | { do: "flag"; flag: string; add?: Amount; set?: number }
  | { do: "addEvent"; event: string; discard?: boolean } // discard = into the discard pile, unless it is already in play
  | { do: "drawAgain"; remove?: boolean } // ignore this event's battle and reveal another
  | { do: "orderEvents"; from: number } // look at the next events and put them back in any order
  | { do: "keyMoment" }
  | { do: "choose"; by?: "enemy" | "heroes"; prompt: string; options: { label: string; effects: Effect[] }[] }
  | { do: "if"; when: Cond; then: Effect[]; else?: Effect[] }
  | { do: "log"; text: string }
  | { do: "end"; result?: Result; text?: string };

export type Cond =
  | { flag: string; gte: number }
  | { keyMoment: number }
  | { controlled: Side; gte: number }
  | { tile: string; controlledBy: Side }
  | { wilderness: true } // the acting hero is on a wilderness tile
  | { defeated: number } // champions defeated so far
  | { round: number }
  | { heroAt: string; gte: number } // this many heroes stand on the tile
  | { heroAtTag: string } // a hero stands on a tile with this tag, and no champion does
  | { tag: string } // a tile with this tag is on the map
  | { activeTag: string } // the active flank has this tag
  | { champion: string } // this champion is on the map
  | { commander: Side; is: "ready" | "shaken" } // on this tile
  | { commandersReady: Side } // every one on the map
  | { shaken: Side } // that side has shaken units on this tile
  | { fire: Side } // a line of that side is burning on this tile
  | { changed: true } // this card has changed something so far, such as adding or refreshing units
  | { stress: number } // the hero has at least this much
  | { attack: Side; line?: Line } // the revealed unit card belongs to this side and line
  | { all: Cond[] }
  | { any: Cond[] }
  | { not: Cond };

// ---------- Content pack ----------
/** action costs 1 action; free costs none; the others are responses */
export type Timing = "action" | "free" | ResponseTiming;
/**
 * unitCard = after a unit card is revealed, before it resolves; championDefeated, absorbed = after this hero does that;
 * heroMoved = after another hero moves onto a battle tile; turnStart = at the start of any turn, before the event
 */
export const TIMINGS = ["action", "free", "afterDice", "battleStart", "unitCard", "championDefeated", "absorbed", "heroMoved", "turnStart"] as const;
export type ResponseTiming = Exclude<(typeof TIMINGS)[number], "action" | "free">;

/** only = limits a response to a fight against a champion, to a skirmish or to an all-out battle */
export interface CardDef { id: string; name: string; text: string; timing: Timing; only?: "champion" | "skirmish" | "all-out"; effects: Effect[] }
/** A card the whole team shares. It works like an ability card. */
export interface HonorDef extends CardDef { ability: Ability; kind: "medal" | "reputation" }
export interface AbilityCardDef extends CardDef { ability: Ability }
export interface PowerDef extends CardDef { ability: Ability } // discard a card of this ability to use it
export interface TierCard { mastered?: Ability[]; hand: string[]; powers: PowerDef[] } // what a class gains on reaching a tier
export interface ClassDef { id: string; name: string; mastered: Ability[]; hand: string[]; powers: PowerDef[]; veteran?: TierCard; legendary?: TierCard }
export interface CommanderDef {
  id: string; index?: string; name: string; tier?: Tier; side: Side; text: string; effects: Effect[]; // index = the number printed on the card
  refresh?: { ability: Ability; cost: number }; // how heroes ready this commander again
}
/** A vile champion: a fight of `difficulty` hits with one ability. */
export interface ChampionDef { id: string; name: string; ability: Ability; difficulty: number }
/** A weapon on an adventure tile. It is crewed while a champion is there, and acts when an event says so. Without `uncrewed`, a random champion arrives. */
export interface WarEngineDef { id: string; index?: string; name: string; tier?: Tier; text: string; crewed: Effect[]; uncrewed?: Effect[] }
export interface UnitCardDef {
  id: string; name?: string; side: Side; line: Line; tier: Tier; count: number; text: string; effects: Effect[];
  scenarios?: string[]; // only in the decks of these scenarios
}
export interface EventDef {
  id: string; index?: string; name: string; text: string; now: Effect[];
  battle: "skirmish" | "all-out" | "none" | "draw-again"; keyMoment?: boolean;
  noCommanders?: boolean; // an all-out battle without commander powers
  remove?: boolean; // leaves the game once used
  pickFace?: boolean; // a hero on the active flank may set the skirmish die
  battleAt?: Where; // fight there instead of on the active flank
  before?: Effect[]; after?: Effect[]; // at the start and the end of the battle phase
}
export interface TilePower { name: string; text: string; ability: Ability; cost: number; effects: Effect[] }
export interface Objective {
  id: string; name: string; text: string; ability: Ability;
  kind: "conflict" | "examine"; difficulty: number; // for examine, difficulty is the action cost
  effects: Effect[]; repeatable?: boolean; requires?: Cond;
}
export type UnitSetup = Partial<Record<Line, { ready?: number; shaken?: number; barricade?: number; tactic?: number; fire?: number; slots?: Slot[] }>>; // slots = where each unit stands, left to right; without it they spread out
export const TERRAINS = ["field", "forest", "rock", "water", "road", "ruin"] as const;
export type Terrain = (typeof TERRAINS)[number];
export interface TileDef {
  id: string; name: string; kind: "battle" | "adventure";
  x: number; y: number; // position of the tile's center; decimals are fine
  rotate?: number; // degrees, clockwise
  shape?: "trapezoid" | "hexagon"; // adventure tiles only; battle tiles are always long hexagons
  terrain?: Terrain;
  stop?: boolean; wilderness?: boolean; tags?: string[]; power?: TilePower; objectives?: Objective[]; champion?: string | string[]; warEngine?: string;
  flank?: Flank; // battle tiles only: the flank token that starts here
  battle?: { alliance: UnitSetup; enemy: UnitSetup; commanders: string[]; neighbors: string[] };
}
export interface ScenarioDef {
  id: string; name: string; intro: string; tier?: Tier; rules?: Partial<RuleSet>; // tier defaults to recruit
  goal?: string; // shown to players during the game
  start: string | string[]; // with several tiles, each player picks one
  activeFlank: string;
  tiles: TileDef[]; paths: { a: string; b: string; road?: boolean; enemySide?: boolean }[]; // enemySide = the path touches the enemy half of a battle tile, so heroes can't leave that way
  events: { event: string; count: number }[];
  keyMoments: { text: string; effects: Effect[] }[];
  special?: { id: string; text: string; effects: Effect[] }[]; // what "special" cards do in this scenario
  triggers?: { when: Cond; effects: Effect[] }[]; // each fires once, as soon as its condition is true
  honor?: string[]; // honor cards in play from the start, on top of any the team has earned. An id can repeat
  hands?: Record<string, Record<string, number>>; // class id -> ability card id -> how many more (or fewer) than its tier gives
  withoutEquipment?: string[]; // equipment cards left out of this scenario
  outcomes?: { when: Cond; result: Result; text: string }[]; // first match when every flank is controlled
}
export interface Pack {
  format: 1; id: string; name: string; sideNames?: Record<Side, string>; rules?: Partial<RuleSet>;
  honor?: HonorDef[]; abilityCards: AbilityCardDef[]; equipment: CardDef[]; classes: ClassDef[];
  commanders: CommanderDef[]; champions: ChampionDef[]; warEngines?: WarEngineDef[];
  unitCards: UnitCardDef[]; events: EventDef[]; scenarios: ScenarioDef[];
}

// ---------- Game state (plain JSON) ----------
export interface CardInst { uid: string; card: string }
/** One space: empty, ready or shaken (capital = on a barricade), or on fire. */
export type Slot = "" | "r" | "s" | "R" | "S" | "f";
export interface LineState { slots?: Slot[]; ready: number; shaken: number; tactic: number; barricade: number; fire: number }
export interface TileState {
  id: string; stop: boolean; wilderness: boolean; champions: string[]; warEngine?: string | null; done: string[];
  controlled: Side | null;
  tokens?: string[]; // flank tokens here
  lines: Record<Side, Record<Line, LineState>> | null;
  commanders: { id: string; ready: boolean }[];
}
export interface Hero {
  id: string; name: string; classId: string; tile: string; stress: number;
  hand: CardInst[]; discard: CardInst[]; // discard = used cards, which resting can bring back. Cards lost to stress are gone
  equipment: CardInst[];
}
/** by = whose card or power this is. Events have no owner, so whoever a choice favors makes it. */
export interface Ctx { by?: "enemy" | "event"; hero?: string; tile?: string; n?: number; aimed?: boolean; fight?: { side: Side; line: Line; difference: number }; source?: Source; step?: string } // source = the card behind this effect; step = what to call it in a question
export interface HitTarget { tile: string; side: Side; line: Line }
export type RollUse =
  | { kind: "conflict"; hero: string; difficulty: number; tile: string; champion?: string; objective?: string }
  | { kind: "check"; ctx: Ctx; results: { min: number; effects: Effect[] }[] }
  | { kind: "attack"; effect: Extract<Effect, { do: "roll" }>; tile: string; ctx: Ctx };

/** Work the engine still has to do. Being plain data, a half-finished turn survives a server restart. */
export type Task =
  | { t: "effect"; effect: Effect; ctx: Ctx }
  | { t: "hit"; target: HitTarget; n: number; asked?: boolean; destroy?: boolean; pierce?: boolean; single?: boolean }
  | { t: "stress"; hero: string; n: number }
  | { t: "start"; hero: string }
  | { t: "engine"; tile: string }
  | { t: "draw"; hero: string }
  | { t: "burn"; target: HitTarget; block: number }
  | { t: "spendTactics" }
  | { t: "units"; target: HitTarget; ready: number; shaken: number; hero?: string } // new units, whose side picks their spaces
  | { t: "gain"; hero: string; card: string }
  | { t: "roll"; n: number; label: string; tile: string; use: RollUse }
  | { t: "rollDone" }
  | { t: "window"; timing: ResponseTiming; tile: string; heroes?: string[]; n?: number }
  | { t: "battle" }
  | { t: "commanders"; side: Side }
  | { t: "commander"; id: string; tile?: string }
  | { t: "afterEvent"; hero: string }
  | { t: "reveal"; card?: string }
  | { t: "resolve"; card: string }
  | { t: "battleOn"; face?: number }
  | { t: "reshuffle" }
  | { t: "fight"; line: Line }
  | { t: "control" }
  | { t: "advance"; from: string; to: string; side: Side } // the flank tokens and victors move on
  | { t: "phase"; phase: Phase }
  | { t: "endTurn" };

export interface Option { label: string; note?: string; tasks: Task[]; tile?: string } // with a tile, players can also click it on the board
/** `heroes` lists who must answer. It can also hold ENEMY, for the player who runs the enemy side. */
export type Prompt =
  | { kind: "response"; timing: ResponseTiming; tile: string; heroes: string[]; n?: number }
  | { kind: "absorb"; target: HitTarget; n: number; heroes: string[]; destroy?: boolean; pierce?: boolean; single?: boolean }
  | { kind: "overflow"; heroes: string[]; n: number }
  | { kind: "dice"; heroes: string[]; max: number; ignore?: boolean }
  | { kind: "returnCards"; heroes: string[]; max: number; not?: Ability }
  | { kind: "units"; heroes: string[]; target: HitTarget; ready: number; shaken: number } // pick a space for each
  | { kind: "choose"; heroes: string[]; text: string; options: Option[] };

/** Something players should see happen, in order. The browser plays these over the board; the state itself is already final. */
export type Beat =
  | { kind: "card"; index?: string; deck: "event" | "unit" | "commander" | "ability" | "power" | "equipment" | "tile" | "champion" | "flank" | "engine" | "setup"; title: string; text: string; sub?: string; side?: Side; ability?: Ability }
  | { kind: "dice"; label: string; faces: Face[]; bonus: number; needs?: number; note?: string }
  | { kind: "battle"; tile: string; lines: Line[]; commanders: boolean; allOut: boolean }
  | { kind: "keyMoment"; value: number; text: string }
  | { kind: "line"; text: string }; // a result, shown under the card or dice that caused it

/** What a question is about. Players see it above the question. */
export type Source = Exclude<Beat, { kind: "dice" | "line" }>;

export type Phase = "event" | "action" | "respite" | "battle";
export interface PublicState {
  scenario: string; rules: RuleSet; heroes: Hero[]; tiles: TileState[];
  activeFlank: string; keyMoment: number; flags: Record<string, number>; fired: number[];
  round: number; defeated?: number;
  honor?: CardInst[]; honorDiscard?: CardInst[]; // shared by the team; each works once per battle
  memo?: { line?: Line; tile?: string; hits?: number; changed: number }; // what the current card has done so far
  turn: { index: number; phase: Phase; actions: number; encounters?: string[]; event: string | null; silent?: boolean; noLeaveStress?: boolean; stopped?: boolean; remote?: boolean; again?: boolean; remove?: boolean; battleTile?: string };
  battle: {
    kind: "skirmish" | "all-out"; tile?: string; lines: Line[]; commanders: boolean; keep: Side[]; counted?: { side: Side; line: Line; n: number }[]; ignoreShaken?: HitTarget[]; discount?: (HitTarget & { n: number })[];
    ties?: boolean; attack?: boolean; raise?: string; // raise = the tile that gains units
    fight?: { side: Side; line: Line; difference: number; woeHits?: boolean; noWoe?: boolean; moreDice?: number; destroy?: Side[]; retarget?: Line | "any"; cancelled?: boolean; again?: number };
    card: { id: string; difference: number } | null } | null;
  roll: { faces: Face[]; bonus: number; woeTimes?: number; label: string; use: RollUse; open: boolean } | null;
  stack: Task[]; prompt: Prompt | null; source?: Source;
  log: string[];
  beats?: { n: number; beat: Beat }[]; // the most recent ones, numbered without gaps
  over: { result: Result; text: string } | null;
  back?: string; // the hero (or ENEMY) who may go back to the previous menu
}
export interface GameState extends PublicState {
  secret: {
    back?: GameState; // the state "back" returns to
    rng: [number, number, number, number]; nextUid: number;
    events: string[]; eventDiscard: string[]; equipment: string[];
    units: Record<Side, Record<Line, string[]>>; unitDiscard: Record<Side, Record<Line, string[]>>;
  };
}

export type Action =
  | { type: "drawEvent" }
  | { type: "move"; to: string }
  | { type: "conflict"; objective?: string; champion?: string; actions: number; cards: string[] } // no objective = a champion here
  | { type: "encounter"; target: "power" | "commander" | "objective"; id?: string; tile?: string; cards: string[] } // tile = elsewhere, if a power allows it
  | { type: "playCard"; uid: string }
  | { type: "usePower"; power: string; uid: string }
  | { type: "putOutFire"; side: Side; line: Line }
  | { type: "transfer"; from: string; to: string; uid: string }
  | { type: "endActions" }
  | { type: "back" } // return to the previous menu, if nothing was rolled or revealed since
  | { type: "respite"; stress: number; cards: string[] }
  // answers to prompts
  | { type: "pass" }
  | { type: "absorb"; n: number }
  | { type: "discard"; uid: string }
  | { type: "pickDice"; dice: number[] }
  | { type: "pickCards"; cards: string[] }
  | { type: "placeUnits"; spaces: number[] }
  | { type: "choose"; option: number };
