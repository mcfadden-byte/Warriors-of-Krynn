// Brings packs and saved games from older versions up to date: "foot" is now "infantry", and war engines do nothing without a champion.
type Obj = Record<string, unknown>;

const words = (s: string) => s.replace(/\b(foot|missile|mounted) (?=(line|unit|attack)s?\b)/gi, (_, l: string) => `${/foot/i.test(l) ? "Infantry" : l[0].toUpperCase() + l.slice(1).toLowerCase()} `);

export function upgrade<T>(x: T, key = ""): T {
  if (typeof x === "string") return ((key === "line" || key === "lines") && x === "foot" ? "infantry" : words(x)) as T;
  if (Array.isArray(x)) return x.map((v) => upgrade(v, key)) as T;
  if (!x || typeof x !== "object") return x;
  const out = Object.fromEntries(Object.entries(x).map(([k, v]) => [k === "foot" && key !== "flags" ? "infantry" : k, upgrade(v, k)])) as Obj;
  if ("crewed" in out && "uncrewed" in out) {
    delete out.uncrewed;
    // The editor used to write both halves into the text.
    if (typeof out.text === "string") out.text = out.text.replace(/\s*Not crewed: .*$/s, "").replace(/^Crewed: (.)/, (_, c: string) => c.toUpperCase());
  }
  return out as T;
}
