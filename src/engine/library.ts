// The cards every pack starts with. The editor and new rooms use this pack.
import krynn from "../../packs/krynn.json";
import demo from "../../packs/demo.json";
import { addCards } from "./merge";
import type { Pack } from "./types";

const REAL = krynn as unknown as Pack, OLD = demo as unknown as Pack;
export const builtIn = (): Pack => structuredClone(REAL);
/** What rooms used before the real cards were built in. */
export const oldDemo = (): Pack => structuredClone(OLD);

/** Swaps the old demo's placeholder cards for the real ones, once. Scenarios and self-made cards stay. */
export function withCards(p: Pack): Pack {
  const has = (x: Pack) => p.unitCards.some((c) => x.unitCards.some((d) => d.id === c.id));
  if (!has(OLD) || has(REAL)) return p;
  const out = addCards(p, REAL, OLD);
  if (out.name === OLD.name) out.name = REAL.name;
  return out;
}
