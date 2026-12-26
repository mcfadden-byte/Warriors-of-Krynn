import { Room, type Env } from "./room";
export { Room };

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no I, L, O, 0 or 1
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => ALPHABET[b % ALPHABET.length]).join("");

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/api/rooms" && req.method === "POST") {
      for (let i = 0; i < 5; i++) {
        const code = newCode();
        if (await env.ROOMS.get(env.ROOMS.idFromName(code)).create(code)) return Response.json({ code });
      }
      return new Response("Could not create a room", { status: 503 });
    }
    const m = /^\/api\/rooms\/([A-Z2-9]{6})\/ws$/.exec(url.pathname);
    if (m) {
      if (req.headers.get("Upgrade") !== "websocket") return new Response("Expected a WebSocket", { status: 426 });
      if (req.headers.get("Origin") !== url.origin) return new Response("Wrong origin", { status: 403 });
      return env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(req);
    }
    return new Response("Not found", { status: 404 });
  },
};
