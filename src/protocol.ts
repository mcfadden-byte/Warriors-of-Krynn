import type { Action, Pack, PublicState } from "./engine/types";

export interface Seat { id: string; name: string; classId: string; player: string } // one hero; a player may hold several
export interface Lobby {
  code: string; host: string; scenario: string; packVersion: number; seats: Seat[];
  players: { id: string; name: string; online: boolean }[];
}
export type ClientMessage =
  | { t: "hello"; token: string; name: string }
  | { t: "addHero"; name: string; classId: string }
  | { t: "removeHero"; id: string }
  | { t: "takeHero"; id: string } // adopt a hero whose player is offline
  | { t: "scenario"; id: string }
  | { t: "pack"; pack: unknown }
  | { t: "start" }
  | { t: "backToLobby" }
  | { t: "act"; hero: string; action: Action };
export type ServerMessage =
  | { t: "pack"; pack: Pack }
  | { t: "sync"; you: string; lobby: Lobby; state: PublicState | null }
  | { t: "error"; message: string; details?: string[] };
export const MAX_PACK_BYTES = 500_000;
