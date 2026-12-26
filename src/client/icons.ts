import type { Ability, Face, Line } from "../engine/types";
import { svg } from "./dom";

const PATHS = {
  str: "M12 2L14.5 5V14H9.5V5ZM6 14H18V16.5H13.5V22H10.5V16.5H6Z", // sword
  dex: "M3 5L11 12L3 19V14L6 12L3 10ZM11 5L20 12L11 19V14L14 12L11 10Z", // speed
  con: "M12 21C5 15 3 12 3 8.5C3 5.5 5.2 4 7.5 4C9.5 4 11 5 12 7C13 5 14.5 4 16.5 4C18.8 4 21 5.5 21 8.5C21 12 19 15 12 21Z", // heart
  int: "M3 5C6 4 9 4.5 11.3 6.5V20C9 18 6 17.5 3 18.5ZM21 5C18 4 15 4.5 12.7 6.5V20C15 18 18 17.5 21 18.5Z", // book
  wis: "M12 5C7 5 3.5 8.5 1.5 12C3.5 15.5 7 19 12 19S20.5 15.5 22.5 12C20.5 8.5 17 5 12 5ZM12 8A4 4 0 1 1 12 16A4 4 0 1 1 12 8Z", // eye
  cha: "M3 7L7.5 11L12 4L16.5 11L21 7L19 18H5Z", // crown
  equipment: "M4 10C4 6.5 7 5 12 5S20 6.5 20 10V11H14V10H10V11H4ZM4 12.5H10V15H14V12.5H20V19H4Z", // chest
  stress: "M12 2.5C6.8 2.5 3.5 6 3.5 10.5C3.5 13.3 4.8 15.3 7 16.5V20.5H17V16.5C19.2 15.3 20.5 13.3 20.5 10.5C20.5 6 17.2 2.5 12 2.5ZM8.5 9A2 2 0 1 1 8.5 13A2 2 0 1 1 8.5 9ZM15.5 9A2 2 0 1 1 15.5 13A2 2 0 1 1 15.5 9ZM12 13.5L13.2 16H10.8Z", // skull
  hit: "M12 2L14.5 9.5L22 12L14.5 14.5L12 22L9.5 14.5L2 12L9.5 9.5Z",
  foot: "M4 4L8.5 7H15.5L20 4V20L15.5 17H8.5L4 20Z", missile: "M1 12L7 4H22L18 12L22 20H7Z", mounted: "M2 12L7 4H17L22 12L17 20H7Z",
} as const;
export type IconName = keyof typeof PATHS;
export const icon = (name: IconName, size = 24, cls = ""): SVGElement =>
  svg("svg", { viewBox: "0 0 24 24", width: size, height: size, "aria-hidden": "true", class: `icon ${cls}` }, svg("path", { d: PATHS[name], fill: "currentColor", "fill-rule": "evenodd" }));

export const LINE_ICON: Record<Line, IconName> = { foot: "foot", missile: "missile", mounted: "mounted" };
export const FACE_TEXT: Record<Face, string> = { miss: "miss", hit: "1 hit", double: "2 hits", woe: "woe" };
export const faceIcons = (f: Face): SVGElement[] => (f === "miss" ? [] : f === "woe" ? [icon("stress", 30)] : f === "hit" ? [icon("hit", 28)] : [icon("hit", 22), icon("hit", 22)]);
export const abilityClass = (a?: Ability) => (a ? `ability-${a}` : "ability-none");
