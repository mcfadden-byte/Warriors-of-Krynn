import type { Action, Hero, Pack, PublicState, Side } from "../engine/types";
import { ENEMY, byId } from "../engine/rules";
import type { ClientMessage, Lobby } from "../protocol";

/** What the player has selected but not sent yet. */
export const ui = {
  name: "", code: "", heroName: "", classId: "", tile: null as string | null, logOpen: false, classOpen: false, tradeOpen: false, boardFirst: false,
  cards: new Set<string>(), spaces: null as number[] | null, dice: new Set<number>(), extra: 0, ending: false,
  detail: null as { hero: string; kind: "card" | "power"; id: string } | null,
};
export function clearSelection() { ui.cards.clear(); ui.spaces = null; ui.dice.clear(); ui.extra = 0; ui.ending = false; ui.detail = null; ui.boardFirst = false; }

/** Everything a panel needs to draw itself. */
export interface View {
  p: Pack; s: PublicState; lobby: Lobby; you: string;
  mine: Hero[];
  enemy: boolean; // this player answers for the enemy right now
  busy: boolean; // events are still playing over the board, so nothing can be chosen yet
  act: (hero: string, action: Action) => void;
  send: (m: ClientMessage) => void;
  render: () => void;
}

export const sideName = (p: Pack, s: Side) => p.sideNames?.[s] ?? (s === "enemy" ? "Enemy" : "Alliance");
export const enemyName = (p: Pack) => sideName(p, "enemy");
/** The name of whoever must answer: a hero, or the enemy side. */
export const nameOf = (v: View, id: string) => (id === ENEMY ? enemyName(v.p) : byId(v.s.heroes, id).name);
