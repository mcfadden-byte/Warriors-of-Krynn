import type { Action, Pack, PublicState } from "./engine/types";

export interface Seat { id: string; name: string; classId: string; player: string; request?: string } // one hero; a player may hold several. request = a player asking for it
export interface Lobby {
  enemy: string | null; // who makes the enemy's decisions; with nobody there, the current hero's player does
  campaign: { honor: string[]; lost: boolean; medal?: string }; // carried from battle to battle in this room; medal = the one chosen for the battle just won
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
  | { t: "campaign"; honor: string[]; lost: boolean } // the host sets what the team has earned
  | { t: "medal"; id: string }
  | { t: "start" }
  | { t: "backToLobby" }
  | { t: "act"; hero: string; action: Action };
export type ServerMessage =
  | { t: "pack"; pack: Pack }
  | { t: "sync"; you: string; lobby: Lobby; state: PublicState | null }
  | { t: "error"; message: string; details?: string[] };
export const MAX_PACK_BYTES = 500_000;
