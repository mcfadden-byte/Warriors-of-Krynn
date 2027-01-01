# Warriors of Krynn

A rules-enforcing, 2D, multiplayer web game based on the mechanics of Dragonlance: Warriors of Krynn. An unofficial fan project. `packs/krynn.json` holds the text of the real cards, so keep this repository private.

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
| `packs/krynn.json` | The built-in cards and practice battle, which the editor and new rooms start with |
| `packs/demo.json` | The old placeholder pack. The tests use it, and saved packs based on it get the real cards |
| `/editor` on the site | Visual scenario editor. The code is in `src/client/editor/` |
| `AUTHORING.md` | The pack format, for editing by hand |
| `src/engine/engine.ts` | The rules: `reduce(pack, state, hero, action)` |
| `src/engine/rules.ts` | Default numbers and shared legality checks |
| `src/engine/validate.ts` | Pack checker |
| `src/worker/room.ts` | One Durable Object per game room |
| `src/client/` | Browser interface: `stage.ts` plays cards and dice over the board, `heroes.ts` draws the hero panels |

## Rules that are still my reading

The rules follow rulebook pages 8 to 11 and the printed cards. These points aren't settled by them. "Pack" means you can change it under `rules` in JSON.

| Rule | Current behavior | Change it in |
| --- | --- | --- |
| Tactic tokens | Stay until the battle ends, then lines that fought lose the ones they fought with. Page 10 removes them as soon as strength is counted | `spendTactics` in `engine.ts` |
| Class powers | No limit on uses. Each use takes a matching ability card | `playable()` |
| Battle die | Woe, blank, three single hits, one double hit, read from photos of two corners | Pack: `battleDie` |
| Cards lost to stress | Gone for the rest of the battle. Cards played or paid as a cost can come back by resting | `answer()`, `restore()` |
| Units removed by an effect | Shaken ones first | `lines.ts` |
| Hits on a line | Barricades, then ready units, then shaken ones | `lines.ts` |
| Barricaded units | Cards that shake units don't affect them | `lines.ts` |
| Where units stand | New units go where their side chooses. Starting units go where the editor puts them, or spread over both halves. Fire removes the units on the half it burns | `lines.ts` |
| Both sides out of ready units | The enemy takes the flank | `control()` |
| Units that move on with a flank token | Ready ones first, one of each type, as far as there is room | Pack: `advanceUnits` |
| "Any line" on a class power used as an action | Any line on any flank | The power's `where` |
| Attack on an empty line | Still rolls, so woe can hurt the attacker | `resolve()` |

## The enemy player

One player can take the enemy side, in the lobby or during a game. The enemy decides:

- every choice on enemy unit cards and enemy commanders
- on event cards, the choices that favor the enemy: where fire goes (on either side's line), which enemy line gets units or barricades, which allied line is hit
- where enemy victors go after taking a flank

If nobody holds the role, or that player is offline, whoever's turn it is decides. The published game is fully cooperative, so this role isn't in the rulebook. To change who decides, edit `enemyDecides()` in `src/engine/engine.ts`, or set `by` on a `choose` effect.

## Classes

| Class | Source |
| --- | --- |
| Cleric, Rogue, Sorcerer | Real powers, read from a photo. Guessed: the Rogue's Dirty Fighting stress (2), the Cleric's STR card and the Sorcerer's DEX card |
| Barbarian | Real hand and powers. Dauntless isn't labeled as the Barbarian's in the source, but it fits the pattern and sits beside their other cards |
| Fighter | Real hand. Powers and mastered abilities are placeholders |
| Ranger, Druid | Camouflage and Wild Strike follow a news article. The rest are placeholders |
| Bard, Monk, Paladin, Warlock, Wizard | Placeholders |
