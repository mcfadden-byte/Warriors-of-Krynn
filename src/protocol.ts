import type { Ability, Action, Pack, PublicState } from "./engine/types";

export interface Seat { id: string; name: string; classId: string; player: string; request?: string } // one hero; a player may hold several. request = a player asking for it
export interface Lobby {
  enemy: string | null; // who makes the enemy's decisions; with nobody there, the current hero's player does
  campaign: { cards?: Partial<Record<Ability, number>>; lost: boolean }; // set by the host before a battle; without cards, the scenario's own numbers
  code: string; host: string; scenario: string; packVersion: number; seats: Seat[];
  players: { id: string; name: string; online: boolean }[];
}
export type ClientMessage =
  | { t: "hello"; token: string; name: string }
  | { t: "addHero"; name: string; classId: string }
  | { t: "removeHero"; id: string }
  | { t: "requestHero"; id: string } // ask for a hero; granted at once if its player is offline
  | { t: "giveHero"; id: string; to: string }
  | { t: "declineHero"; id: string }
  | { t: "enemy"; player: string | null }
  | { t: "scenario"; id: string }
  | { t: "pack"; pack: unknown }
  | { t: "campaign"; lost?: boolean; cards?: Partial<Record<Ability, number>> } // changes what is given
  | { t: "start" }
  | { t: "backToLobby" }
  | { t: "act"; hero: string; action: Action };
export type ServerMessage =
  | { t: "pack"; pack: Pack }
  | { t: "sync"; you: string; lobby: Lobby; state: PublicState | null }
  | { t: "error"; message: string; details?: string[] };
export const MAX_PACK_BYTES = 500_000;
export const MAX_HONOR = 20; // honor cards of one ability
