// sfc32: small, fast and serializable. The state stays on the server, so clients can't predict rolls.
export type Rng = [number, number, number, number];

export function next(r: Rng): number {
  let [a, b, c, d] = r;
  const t = (((a + b) | 0) + d) | 0;
  d = (d + 1) | 0;
  a = b ^ (b >>> 9);
  b = (c + (c << 3)) | 0;
  c = (c << 21) | (c >>> 11);
  c = (c + t) | 0;
  r[0] = a; r[1] = b; r[2] = c; r[3] = d;
  return (t >>> 0) / 4294967296;
}
export const pick = <T>(r: Rng, xs: T[]): T => xs[Math.floor(next(r) * xs.length)];
export function shuffle<T>(r: Rng, xs: T[]): T[] {
  for (let i = xs.length - 1; i > 0; i--) {
    const j = Math.floor(next(r) * (i + 1));
    [xs[i], xs[j]] = [xs[j], xs[i]];
  }
  return xs;
}
