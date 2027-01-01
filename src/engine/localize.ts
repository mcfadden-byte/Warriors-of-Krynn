// Puts a pack's own side names into the card texts players read. Saved packs and the editor keep the original wording.
import type { Pack } from "./types";

const TEXTS = new Set(["text", "prompt", "label", "goal", "intro"]);
const PRINTED = { Alliance: "alliance", "Dragon Army": "enemy" } as const;

export function withSideNames(p: Pack): Pack {
  const name = (printed: string) => p.sideNames?.[PRINTED[printed as keyof typeof PRINTED]]?.trim() || printed;
  if (Object.keys(PRINTED).every((x) => name(x) === x)) return p;
  const swap = (s: string) => s.replace(/\b(?:(an?) )?(Alliance|Dragon Army)\b/gi, (all, article: string | undefined, printed: string) => {
    if (!(printed in PRINTED)) return all; // only as printed, with capitals
    const to = name(printed);
    return article ? `${article[0]}${/^[aeiou]/i.test(to) ? "n" : ""} ${to}` : to;
  });
  const walk = (v: unknown, key = ""): unknown =>
    typeof v === "string" ? (TEXTS.has(key) ? swap(v) : v)
      : Array.isArray(v) ? v.map((x) => walk(x, key))
        : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)])) : v;
  return walk(p) as Pack;
}
