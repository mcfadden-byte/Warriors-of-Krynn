# Warriors of Krynn

A rules-enforcing, 2D, multiplayer web game based on the mechanics of Dragonlance: Warriors of Krynn. The demo content is original.

## Run it (Ubuntu)

Needs Node 22 or later.

    npm install
    npm run dev        # http://localhost:8787
    npm run check      # types and rule tests

To try multiplayer alone, add three heroes yourself, or open a private window as a second player.

## Deploy

    npx wrangler login
    npm run deploy

This creates its own Worker, separate from your website. `wrangler.jsonc` sets two addresses: the `workers.dev` one and `krynn.jonahmcfadden.com`. Cloudflare creates the DNS record for the second when a deploy succeeds.

Anyone with the URL can create a room. A room deletes itself after 30 days without activity; every move or visit restarts the count. To change that, edit `IDLE_MS` in `src/worker/room.ts`.

## Where things are

| Path | Purpose |
| --- | --- |
| `packs/demo.json` | Maps, commanders, events, classes, cards |
| `/editor` on the site | Visual scenario editor. The code is in `src/client/editor/` |
| `AUTHORING.md` | The pack format, for editing by hand |
| `src/engine/engine.ts` | The rules: `reduce(pack, state, hero, action)` |
| `src/engine/rules.ts` | Default numbers and shared legality checks |
| `src/engine/validate.ts` | Pack checker |
| `src/worker/room.ts` | One Durable Object per game room |
| `src/client/` | Browser interface: `stage.ts` plays cards and dice over the board, `heroes.ts` draws the hero panels |

## Check these against your rulebook

I worked from public summaries, not the full rulebook. These points were missing, unclear or contradictory there, so I chose a reading. "Pack" means you can change it under `rules` in JSON.

| Rule | Current behavior | Change it in |
| --- | --- | --- |
| Unit cards | `known-1`, `known-2` and `known-3` are real; which deck each belongs to is a guess. The rest are placeholders | Pack: `unitCards` |
| Constitution card | Recovers 1 stress for a hero on your tile. The number was blurry in the photo | Pack: `abilityCards` |
| Charisma timing | Free, like the other ability cards | Pack: `abilityCards` |
| Dexterity off a champion's tile | Still costs the usual stress | `step` effect |
| Setup tactic tokens | None, unless the scenario asks for them; then the first hero places them | Pack or scenario: `startingTactics` |
| Beating a difficulty | Equipment only for champions, and only with more hits than the difficulty | `rollDone()` |
| Keeping tactic tokens | No official ability found. The War Banner demo card shows how one works | Pack: `keepTactics` effect |
| Action-timed cards | Cost 1 action | `playCard()` |
| Equipment | Used once, then gone | `playCard()` |
| Attack on an empty line | Still rolls, so woe can hurt the attacker | `fight()` |
| Both sides out of ready units | The enemy takes the flank | `control()` |
| After a flank is won | The loser's units are removed. The victor may move up to 2 units from each line to adjacent flanks and split them freely. The rest stay | Pack: `advanceUnits` |
| Active flank after a win | Moves to an adjacent flank, which the victor picks | `control()` |
| Commanders after a flank falls | They stay there and have no more effect | `control()` |
| Where units stand | Spread evenly over both halves of a line. Fire removes the units on the half it burns | `lines.ts` |
| Barricades | Assumed to be on ready units first | `shakeUnits` effect |
| Veteran and Legendary class cards | Each class gets 2 more ability cards per tier (its mastered abilities, as a placeholder) and no new powers yet | Editor: Classes |
| Random champions | Any champion up to the scenario's tier | `championPool()` |
| When war engines act | When an event says so, and only with a champion on their tile | Editor: Events |

## The enemy player

One player can take the enemy side, in the lobby or during a game. The enemy decides:

- every choice on enemy unit cards and enemy commanders
- on event cards, the choices that favor the enemy: where fire goes (on either side's line), which enemy line gets units or barricades, which allied line is hit
- where enemy victors go after taking a flank

If nobody holds the role, or that player is offline, whoever's turn it is decides. The published game is fully cooperative, so I found no official list for this role. To change who decides, edit `enemyDecides()` in `src/engine/engine.ts`, or set `by` on a `choose` effect.

## Classes

| Class | Source |
| --- | --- |
| Cleric, Rogue, Sorcerer | Real powers, read from a photo. Guessed: the Rogue's Dirty Fighting stress (2), the Cleric's STR card and the Sorcerer's DEX card |
| Barbarian | Real hand and powers. Dauntless isn't labeled as the Barbarian's in the source, but it fits the pattern and sits beside their other cards |
| Fighter | Real hand. Powers and mastered abilities are placeholders |
| Ranger, Druid | Camouflage and Wild Strike follow a news article. The rest are placeholders |
| Bard, Monk, Paladin, Warlock, Wizard | Placeholders |
