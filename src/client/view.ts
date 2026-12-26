import type { Action, Hero, Pack, PublicState } from "../engine/types";
import type { ClientMessage, Lobby } from "../protocol";

/** What the player has selected but not sent yet. */
export const ui = {
  name: "", code: "", heroName: "", classId: "", tile: null as string | null, logOpen: false, boardFirst: false,
  cards: new Set<string>(), dice: new Set<number>(), extra: 0,
  detail: null as { hero: string; kind: "card" | "power"; id: string } | null,
};
export function clearSelection() { ui.cards.clear(); ui.dice.clear(); ui.extra = 0; ui.detail = null; ui.boardFirst = false; }

/** Everything a panel needs to draw itself. */
export interface View {
  p: Pack; s: PublicState; lobby: Lobby; you: string;
  mine: Hero[];
  busy: boolean; // events are still playing over the board, so nothing can be chosen yet
  act: (hero: string, action: Action) => void;
  send: (m: ClientMessage) => void;
  render: () => void;
}
