import { describe, expect, it } from "vitest";
import { MARINOZZ_MENU, menuRows } from "../prisma/demo/marinozz-menu";

/** The MarinoZZ menu as POS items: every dish and size once, with a unique code. */
describe("MarinoZZ menu", () => {
  const rows = menuRows();

  it("has every dish of the food (65) and beverage (41) menus", () => {
    const food = MARINOZZ_MENU.filter((s) => s.book === "F").flatMap((s) => s.dishes.map((d) => d.no));
    const drinks = MARINOZZ_MENU.filter((s) => s.book === "B").flatMap((s) => s.dishes.map((d) => d.no));
    expect(food).toEqual(Array.from({ length: 65 }, (_, i) => i + 1));
    expect(drinks).toEqual(Array.from({ length: 41 }, (_, i) => i + 1));
  });

  it("makes one item per size, with unique codes and names", () => {
    expect(rows).toHaveLength(125);
    expect(new Set(rows.map((r) => r.code)).size).toBe(rows.length);
    expect(new Set(rows.map((r) => r.name)).size).toBe(rows.length);
    expect(rows.every((r) => r.code.length <= 30 && r.name.length <= 200 && r.rate > 0)).toBe(true);
  });

  it("names and prices sizes the way the menu prints them", () => {
    const find = (code: string) => rows.find((r) => r.code === code);
    expect(find("MZ-F011-1")).toMatchObject({ name: "Thai Soup (1:1)", rate: 190, category: "Soup" });
    expect(find("MZ-F011-2")).toMatchObject({ name: "Thai Soup (1:3)", rate: 530 });
    expect(find("MZ-F022-2")).toMatchObject({ name: 'Sausage Ring Pizza (12")', rate: 990 });
    expect(find("MZ-F001")).toMatchObject({ name: "Crispy Chicken Fry (1 pc)", rate: 120 });
    expect(find("MZ-B001-2")).toMatchObject({ name: "Espresso (Double)", rate: 180, category: "Hot Coffee" });
    expect(find("MZ-B041")).toMatchObject({ name: "Water (500 ml)", rate: 20 });
  });
});
