import { readFileSync } from "node:fs";
import { upgrade } from "./migrate";
import { validatePack } from "./validate";

const file = process.argv[2];
if (!file) { console.error("Usage: npm run validate -- packs/my-pack.json"); process.exit(2); }
let problems: string[];
try { problems = validatePack(upgrade(JSON.parse(readFileSync(file, "utf8")))); } catch (e) { problems = [(e as Error).message]; }
if (problems.length) { console.error(problems.map((x) => `- ${x}`).join("\n")); process.exit(1); }
console.log(`${file} is valid.`);
