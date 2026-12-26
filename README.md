# Battle Lines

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

This creates its own Worker, separate from your website, so it can't break the existing site. It prints a `workers.dev` URL. To use a subdomain once your domain is active on Cloudflare, add this to `wrangler.jsonc` and deploy again:

    "routes": [{ "pattern": "battle.jonahmcfadden.com", "custom_domain": true }]

Anyone with the URL can create a room. Rooms delete themselves after 30 idle days.

## Where things are

| Path | Purpose |
| --- | --- |
| `packs/demo.json` | Maps, commanders, events, classes, cards |
| `AUTHORING.md` | How to write your own pack |
| `src/engine/engine.ts` | The rules: `reduce(pack, state, hero, action)` |
| `src/engine/rules.ts` | Default numbers and shared legality checks |
| `src/engine/validate.ts` | Pack checker |
| `src/worker/room.ts` | One Durable Object per game room |
| `src/client/` | Browser interface |

## Check these against your rulebook

I worked from public summaries, not the full rulebook. These points were missing, unclear or contradictory there, so I chose a reading. "Pack" means you can change it under `rules` in JSON.

| Rule | Current behavior | Change it in |
| --- | --- | --- |
| Unit cards | `known-1`, `known-2` and `known-3` are real; which deck each belongs to is a guess. The rest are placeholders | Pack: `unitCards` |
| Constitution and Charisma timing | Free, like Dexterity and Intelligence | Pack: `abilityCards` |
| Dexterity off a champion's tile | Still costs the usual stress | `step` effect |
| Setup tactic tokens | The first hero places 2 on allied lines | Pack: `startingTactics` |
| Keeping tactic tokens | No official ability found. The War Banner demo card shows how one works | Pack: `keepTactics` effect |
| Action-timed cards | Cost 1 action | `playCard()` |
| Equipment | Used once, then gone | `playCard()` |
| Attack on an empty line | Still rolls, so woe can hurt the attacker | `fight()` |
| Both sides out of ready units | The enemy takes the flank | `control()` |
| Units left on a controlled flank | The loser's are removed; the rest of the victor's stay behind | `control()`, `advance()` |
| Victors with two possible flanks | The current player chooses | `control()` |
| Fire on occupied spaces | Displaces units, shaken first | `token` effect |
| Barricades | Assumed to be on ready units first | `shakeUnits` effect |
| Veteran and Legendary tiers | Set `maxStress`, `championLeaveStress` and class cards yourself | Pack |
