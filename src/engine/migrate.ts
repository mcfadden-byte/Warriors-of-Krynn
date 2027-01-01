// Brings packs and saved games from older versions up to date: "foot" is now "infantry", and the active flank can be described like any other place.
type Obj = Record<string, unknown>;

const words = (s: string) => s.replace(/\b(foot|missile|mounted) (?=(line|unit|attack)s?\b)/gi, (_, l: string) => `${/foot/i.test(l) ? "Infantry" : l[0].toUpperCase() + l.slice(1).toLowerCase()} `);

export function upgrade<T>(x: T, key = ""): T {
  if (typeof x === "string") return ((key === "line" || key === "lines") && x === "foot" ? "infantry" : words(x)) as T;
  if (Array.isArray(x)) return x.map((v) => upgrade(v, key)) as T;
  if (!x || typeof x !== "object") return x;
  const out = Object.fromEntries(Object.entries(x).map(([k, v]) => [k === "foot" && key !== "flags" ? "infantry" : k, upgrade(v, k)])) as Obj;
  if (out.do === "activeFlank" && typeof out.tile === "string") { out.where = { tile: out.tile }; delete out.tile; }
  if (out.do === "champion") delete out.tier;
  if (key === "scenarios") delete out.reputation; // scenarios no longer award honor cards
  // Champions used to have more settings than their tokens do.
  if (key === "champions" && "difficulty" in out) for (const k of ["tier", "text", "leaveStress", "stop", "onDefeat"]) delete out[k];
  return out as T;
}
