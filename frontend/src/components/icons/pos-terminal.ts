import { createLucideIcon } from "lucide-react";

/**
 * Point-of-sale terminal: a screen with a card reader on its side, standing on a
 * base beside a keypad. Drawn on lucide's 24px grid so it sizes and colours like
 * the other module icons (stroke follows currentColor, light and dark).
 */
export const PosTerminal = createLucideIcon("pos-terminal", [
  ["rect", { x: "3", y: "2", width: "14", height: "11", rx: "2", key: "screen" }],
  ["path", { d: "M6.5 5.5h7", key: "line-1" }],
  ["path", { d: "M6.5 9h4", key: "line-2" }],
  ["path", { d: "M17 5h1.5a.5.5 0 0 1 .5.5v3a.5.5 0 0 1-.5.5H17", key: "card-reader" }],
  ["path", { d: "M10 13v3", key: "stand" }],
  ["path", { d: "M11 17H4a1 1 0 0 0-1 1v3h8", key: "base" }],
  ["rect", { x: "11", y: "15.5", width: "10", height: "6", rx: "1.5", key: "keypad" }],
  ["path", { d: "M14 18.5h.01", key: "key-1" }],
  ["path", { d: "M18 18.5h.01", key: "key-2" }],
]);
