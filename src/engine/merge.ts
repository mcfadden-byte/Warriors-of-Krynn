// Brings the cards of one pack into another without touching its scenarios.
import type { Pack } from "./types";

const LISTS = ["abilityCards", "equipment", "honor", "classes", "commanders", "champions", "warEngines", "unitCards", "events"] as const;
type Entry = { id: string; scenarios?: string[] };

/** Cards with the same id are replaced, and new ones are added. `placeholders` (the demo's cards) go away unless something kept still uses them. */
export function addCards(pack: Pack, from: Pack, placeholders: Pack): Pack {
  const out = structuredClone(pack), lists = out as unknown as Record<string, Entry[] | undefined>, other = from as unknown as typeof lists, demo = placeholders as unknown as typeof lists;
  const known = new Set(out.scenarios.map((s) => s.id)), left: [string, Entry][] = [], used = new Set<string>();
  const mark = (v: unknown): void => { if (typeof v === "string") used.add(v); else if (v && typeof v === "object") Object.values(v).forEach(mark); };
  mark(out.scenarios);
  for (const k of LISTS) {
    const mine = lists[k] ?? [], theirs = other[k] ?? [];
    if (!theirs.length) { mark(mine); continue; }
    const incoming = new Set(theirs.map((x) => x.id)), sample = new Set((demo[k] ?? []).map((x) => x.id));
    const kept = mine.filter((x) => {
      if (incoming.has(x.id)) return false;
      if (!sample.has(x.id) || x.scenarios) return true;
      left.push([k, x]);
      return false;
    });
    // A card limited to scenarios this pack doesn't have would point nowhere.
    const added = structuredClone(theirs).filter((x) => !x.scenarios || (x.scenarios = x.scenarios.filter((id) => known.has(id))).length);
    lists[k] = [...kept, ...added];
    mark(lists[k]);
  }
  // A kept placeholder can itself mention others, so go on until nothing changes.
  for (let more = true; more;) {
    more = false;
    for (let i = left.length - 1; i >= 0; i--) {
      const [k, x] = left[i];
      if (k === "unitCards" || !used.has(x.id)) continue;
      lists[k]!.push(x); mark(x); left.splice(i, 1); more = true;
    }
  }
  if (from.sideNames && JSON.stringify(out.sideNames ?? null) === JSON.stringify(placeholders.sideNames ?? null)) out.sideNames = { ...from.sideNames };
  return out;
}
