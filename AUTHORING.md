# Writing a pack

The easiest way is the scenario editor at `/editor`. It covers everything here, checks your work, and saves the same JSON files. This page is for editing by hand.

A pack is one JSON file with everything specific to your game. Copy `packs/krynn.json`, edit it, then:

    npm run validate -- packs/my-pack.json

The checker names the exact location of each mistake. To play it, the host loads the file in the lobby. No redeploy is needed.

Ids use lowercase letters, digits and dashes. Abilities are `str dex con int wis cha`. Lines are `infantry missile mounted`. Sides are `alliance enemy`.

## Enemy commander

Add it to `commanders`, then name it in a battle tile's `commanders` list:

    {
      "id": "storm-caller", "name": "The Storm Caller", "side": "enemy",
      "text": "1 hit to every allied line. If the storm has broken, heroes here take 1 stress.",
      "effects": [
        { "do": "hit", "side": "alliance", "line": "all", "amount": 1, "where": "here" },
        { "do": "if", "when": { "flag": "storm", "gte": 1 },
          "then": [{ "do": "stress", "who": "here", "amount": 1 }] }
      ]
    }

`text` is only what players read; `effects` is what happens. Allied commanders also need `"refresh": { "ability": "cha", "cost": 3 }`.

## Map

Each scenario has `tiles` and `paths`.

- `x` and `y` place the center of the tile, and decimals are fine. One `x` is 360 board pixels and one `y` is 230. Battle tiles are 340 by 262; adventure tiles are about 200 by 128.
- `rotate` turns a tile clockwise, in degrees. Use it to fan pieces out; words stay upright past 90.
- `shape` is `trapezoid` (default) or `hexagon`, for adventure tiles. Battle tiles are always long hexagons.
- `terrain` sets the color: `field`, `forest`, `rock`, `water`, `road` or `ruin`.
- Touching pieces are not connected automatically. Only `paths` decide where heroes can move, and the board marks each one: chevrons for roads, dots for the rest.
- `kind` is `battle` or `adventure`.
- A battle tile's `battle` section holds each side's starting units (`slots` can list where each stands, such as `["r", "R", "", "", "s", ""]`: ready, ready on a barricade, shaken; `f` is fire), its commanders, and `neighbors`: the flanks its victors can move to.
- Adventure tiles can have a `power`, `objectives` and a `champion`. `"stop": true` ends movement there.
- An objective is a `conflict` (dice against `difficulty`) or an `examine` (costs `difficulty` actions). `requires` hides it until a condition is met.
- Paths join `a` and `b`. `"road": true` allows travel along any distance of connected road for 1 action. `"enemySide": true` marks a path on the enemy half of a battle tile: heroes can enter that way but not leave.
- `flank` gives a battle tile its flank token: `far-left`, `left`, `center`, `right` or `far-right`. When the tile falls, the token moves to a neighbor, and cards that name that flank follow it.
- `tags` are names cards can use to find a tile, such as `woods` or `rendezvous`.

- `"wilderness": true` marks a wilderness tile. It does nothing alone, but cards can check for it. A tile can't be both stop and wilderness.

- `champion` is one champion id or a list of them. `warEngine` is a war engine id. Both are for adventure tiles only.
- A scenario's `start` is one tile or a list. With a list, each player picks where their hero starts.
- `goal` is shown to players during the game.

## Tiers, champions and war engines

- A scenario's `tier` sets the stress limit (4, 5 or 6), the unit cards, and the class cards.
- A class can have `veteran` and `legendary` sections, each with `mastered`, `hand` and `powers`. Heroes keep the lower ones too.
- Leaving a tile costs 1 stress for each champion on it. The `championLeaveStress` rule changes that.
- A champion has only a `name`, an `ability` and a `difficulty`.
- `warEngines` holds cards with `crewed` effects, used while a champion is on the engine's tile, and `uncrewed` effects. If `uncrewed` is missing, a random champion arrives.
- Champions arrive in three ways: on a tile from the start (`champion`), from an event's `now`, or from a key moment's `effects`.

## Honor cards

`honor` holds Medals and Reputation cards. They look like ability cards, with a `kind` of `medal` or `reputation`, the whole team shares them, and each works once per battle. A scenario's `reputation` is the card earned for a win or a hold, kept for later battles in the same room. `honor` in a scenario lists cards in play from the start, and an id can repeat for more copies.

## Starting cards and equipment

A scenario's `tier` decides which class and unit cards are used. `hands` changes how many ability cards a class starts with, as a difference from its tier: `"hands": { "fighter": { "strength": 1, "constitution": -1 } }`. `withoutEquipment` lists equipment left out of the deck; everything else is in it.

## Unit cards

`unitCards` is one list. Each side has its own deck for each line, built from the cards that match. When a line attacks, its side draws from that deck.

    {
      "id": "pincer", "side": "alliance", "line": "missile", "tier": "recruit", "count": 1,
      "text": "Choose one: apply 1 hit to the missile line, or apply hits to it equal to the difference in combat strength.",
      "effects": [{ "do": "choose", "prompt": "Choose one", "options": [
        { "label": "1 hit", "effects": [{ "do": "hit", "side": "enemy", "line": "missile", "amount": 1, "where": "here" }] },
        { "label": "Hits equal to the difference", "effects": [{ "do": "hit", "side": "enemy", "line": "missile", "amount": "strengthDifference", "where": "here" }] }
      ] }]
    }

- `tier` is `recruit`, `veteran` or `legendary`. A scenario's `tier` adds that tier's cards to the lower ones. It never changes mid-battle.
- For "any line", use `"line": "choose"`. `side` is always the side that is affected.
- For a card that follows the current battle's own rule, use `{ "do": "special", "id": "my-rule" }` and define `my-rule` in each scenario's `special` list.
- To limit a card to certain battles, add `"scenarios": ["my-scenario"]`.
- Every side and line needs at least one card. The full game has 48 recruit, 12 veteran and 12 legendary cards.

## Events and endings

- `events` in the pack defines cards; `events` in a scenario sets how many of each are in its deck.
- `now` runs when drawn. `battle` is `skirmish`, `all-out`, `none`, or `draw-again` to reveal another event.
- Events, commanders and war engines can have an `index`, the number printed on the card.
- Events can also have `noCommanders` (an all-out battle without commander powers), `remove` (leaves the game once used), `pickFace` (a hero on the flank may set the skirmish die), `battleAt` (fight somewhere else), and `before` and `after` effects around the battle.
- The scenario ends once the last entry in `keyMoments` has been read.
- The key moment tracker runs from 0 to 7 in every scenario. A card with `"keyMoment": true` moves it up by 1 and runs that entry of the scenario's `keyMoments` list: the first entry is key moment 1. List up to 7. If the list is shorter, later moments still count up but do nothing.
- To react to the tracker elsewhere, use the condition `{ "keyMoment": 3 }`, which is true from 3 upward.
- `triggers` fire once, as soon as their condition is true.
- `outcomes` are checked in order when every flank is controlled, or when an `end` effect has no `result`.

## Effects

`where`: `here` (the tile of the hero, commander, war engine or `at` effect), `active`, `all`, `choose`, `neighbor`, `neighbors`, `same`, `wilderness`, `withHero`, `fewestAllies`, `{ "tile": "ford" }`, `{ "flank": "left" }` or `{ "tag": "woods" }`.
`line`: a line, `choose`, `choose2`, `any` (split freely), `all`, `fewest`, `most`, `mostReady`, `mostShaken`, `mostBare`, `attacking`, `skirmish` or `same`. Add `having` (`min`, `max`) to limit it to lines of a certain size.
`who`: `self`, `here`, `all`, `choose`, `chooseHere`, `choose2` or `others2`.
Amounts can be a number, `{ "flag": "x" }`, or something counted: `strengthDifference`, `attackers`, `heroes`, `heroesHere`, `stress`, `hits`, `absorbed`, `shortfall`, `shaken`. Use `{ "of": "heroesHere", "times": 2, "plus": 1 }` to change it.
`src/engine/types.ts` explains each of these in a comment.

| `do` | Fields |
| --- | --- |
| `hit` | side, line, amount, where; `destroy`, `pierce`, `single` |
| `roll` | side and line that take the hits, dice, where; `bonus`, `woe`, `as`, `noDoubles`, `destroy`, `pierce` |
| `addUnits`, `refreshUnits`, `shakeUnits`, `removeUnits` | side, line, amount, where |
| `token` | token (`tactic`, `barricade`, `fire`), side, line, amount (negative removes), where |
| `commander` | side, set (`ready`, `shaken`), where |
| `stress` | who, amount (negative heals) |
| `returnCards`, `drawEquipment` | who, amount |
| `gainActions` | amount |
| `pickEquipment` | who, from: draw that many and keep one |
| `ignoreShaken` | side, line, where: shaken units add no strength this battle; use it on `battleStart` cards |
| `moveSilently`, `defeatChampion` | none |
| `moveHero` | who, tile |
| `step` | who; that hero moves one tile of their choice without an action |
| `addDice`, `rerollDice`, `addHits`, `ignoreDice` | amount (`addHits` also takes `"halfStress"`); `afterDice` cards only |
| `activeFlank` | where |
| `at` | where, effects: runs them with "here" set to that place; `times` for several chosen flanks |
| `commandPower` | side, where: a ready commander uses their power |
| `rollCheck` | dice, results: a list of `{ min, effects }` |
| `nextCard`, `pickCard`, `cancelCard`, `retarget`, `fightRule` | unit cards and the fight under way |
| `battleRule` | rule: `ties`, `attack`, `raise` or `skip` |
| `place` | who, to; `within`, `bring`, `then` |
| `removeTokens`, `moveTokens`, `shareHeal`, `removeCard`, `discardFor`, `asHero`, `succeed`, `remoteEncounter`, `gainHonor` | see `types.ts` |
| `setDice`, `changeDice`, `doubleWoe` | `afterDice` cards only |
| `moveChampion`, `drawAgain`, `orderEvents`, `rollLine` | see `types.ts` |
| `champion` | tile (or `here`), champion (`random` picks one, `null` removes all) |
| `warEngines` | none; every war engine with a champion acts |
| `warEngine` | tile, engine (`null` removes) |
| `stopToken`, `wilderness` | tile, on |
| `keepTactics` | side; use it on `battleStart` cards so it applies before lines fight |
| `special` | id of a rule in the scenario's `special` list |
| `flag` | flag, add or set. Flags are your own counters |
| `addEvent` | event; shuffles it into the deck |
| `keyMoment` | none |
| `choose` | prompt, options: a list of `{ label, effects }`, and optionally `by` (`enemy` or `heroes`) for who decides |
| `if` | when, then, else |
| `log` | text |
| `end` | result (`win`, `hold`, `loss`) and text, both optional |

Conditions: `{ "flag": "x", "gte": 2 }`, `{ "keyMoment": 3 }`, `{ "controlled": "enemy", "gte": 2 }`, `{ "tile": "ford", "controlledBy": "alliance" }`, `{ "wilderness": true }` (the acting hero's tile), `{ "defeated": 3 }` (champions), `{ "round": 5 }`, `{ "heroAt": "camp", "gte": 2 }`, `{ "commander": "enemy", "is": "ready" }`, `{ "shaken": "alliance" }`, `{ "fire": "alliance" }`, `{ "changed": true }` (this card has done something), `{ "stress": 3 }`, `{ "champion": "x" }`, `{ "tag": "x" }`, and `all`, `any`, `not`.

Card timing: `action` (1 action), `free`, `battleStart`, `unitCard` (after a unit card is revealed), `afterDice`, `championDefeated`, `absorbed`, `heroMoved`, `turnStart`. `only` limits a card to `champion` fights, a `skirmish` or an `all-out` battle.

To add a new kind of effect, add it to `Effect` in `types.ts`, `EFFECTS` in `validate.ts` and `effect()` in `engine.ts`.

## Rules

Set `rules` on the pack or a scenario: `actionsPerTurn`, `maxStress`, `minHeroes`, `maxHeroes`, `lineCapacity`, `fireSpaces`, `respiteAmount`, `heroesAbsorb` (`false` stops heroes taking hits for units), `championLeaveStress`, `battleDie`, `skirmishDie`, `tacticTokens` (`spent` or `persist`), `startingTactics`, `advanceUnits` (units per line that move on when a flank falls).
