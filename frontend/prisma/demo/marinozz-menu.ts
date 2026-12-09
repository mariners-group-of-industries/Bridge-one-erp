import { db } from "@/lib/prisma/client";

/**
 * The MarinoZZ Chain Restaurant menu (Downloads/Menu/menu.pdf, "All prices are subject to 5% VAT")
 * as POS items of the Marinozz Group business unit. Each menu section is an item category; a dish
 * sold in two sizes (1:1 / 1:3, 9" / 12", Single / Double, 4 / 8 pcs) becomes two items.
 * Dishes are "Service" items: the POS sells them without stock.
 */

type Price = number | [label: string, price: number][];
interface Dish {
  no: number;
  name: string;
  price: Price;
  /** Portion printed on the menu (1 pc, 6 pcs …), kept in the item name. */
  portion?: string;
}
interface Section {
  category: string;
  /** F = food menu, B = beverage & dessert menu (each numbered from 1). */
  book: "F" | "B";
  uom: string;
  dishes: Dish[];
}

const both = (a: string, b: string, pa: number, pb: number): [string, number][] => [
  [a, pa],
  [b, pb],
];

export const MARINOZZ_MENU: Section[] = [
  {
    category: "Appetizers",
    book: "F",
    uom: "Plate",
    dishes: [
      { no: 1, name: "Crispy Chicken Fry", portion: "1 pc", price: 120 },
      { no: 2, name: "French Fries", price: 180 },
      { no: 3, name: "Fish & Chips (with French Fries)", portion: "2 pcs", price: 350 },
      { no: 4, name: "Fried Wonton", portion: "6 pcs", price: 280 },
      { no: 5, name: "Nachos with Cheese", price: 380 },
      { no: 6, name: "Fried Calamari", price: 300 },
      { no: 7, name: "Buffalo Wings", portion: "6 pcs", price: 300 },
      { no: 8, name: "Crispy Breadcrumb Chicken (with French Fries)", price: 350 },
      { no: 9, name: "Prawn Tempura", portion: "3 pcs", price: 350 },
      { no: 10, name: "Chicken Lollipop", portion: "6 pcs", price: 340 },
    ],
  },
  {
    category: "Soup",
    book: "F",
    uom: "Bowl",
    dishes: [
      { no: 11, name: "Thai Soup", price: both("1:1", "1:3", 190, 530) },
      { no: 12, name: "Chicken Corn Soup", price: both("1:1", "1:3", 170, 490) },
      { no: 13, name: "Tom Yam Chicken Prawn", portion: "1:3", price: 750 },
      { no: 14, name: "Cream of Mushroom Soup", price: both("1:1", "1:3", 230, 600) },
      { no: 15, name: "MarinoZZ Special Seafood Soup", portion: "1:3", price: 900 },
    ],
  },
  {
    category: "Salad",
    book: "F",
    uom: "Plate",
    dishes: [
      { no: 16, name: "Chicken Cashew Nut Salad", price: both("1:1", "1:3", 220, 600) },
      { no: 17, name: "MarinoZZ Special Salad", price: both("1:1", "1:3", 350, 750) },
    ],
  },
  {
    category: "Pasta",
    book: "F",
    uom: "Plate",
    dishes: [
      { no: 18, name: "Chicken Naga Pasta", price: 290 },
      { no: 19, name: "Baked Pasta", price: 280 },
      { no: 20, name: "Italian Pasta", price: 300 },
      { no: 21, name: "Pasta Alfredo", price: 420 },
    ],
  },
  {
    category: "Pizza",
    book: "F",
    uom: "Pcs",
    dishes: [
      { no: 22, name: "Sausage Ring Pizza", price: both('9"', '12"', 890, 990) },
      { no: 23, name: "BBQ Chicken Pizza", price: both('9"', '12"', 780, 920) },
      { no: 24, name: "Mexican Hot Pizza", price: both('9"', '12"', 820, 910) },
      { no: 25, name: "Meat Lovers Pizza", price: both('9"', '12"', 750, 850) },
      { no: 26, name: "MarinoZZ Special Pizza", price: both('9"', '12"', 830, 990) },
    ],
  },
  {
    category: "MarinoZZ Platter",
    book: "F",
    uom: "Plate",
    dishes: [
      { no: 27, name: "Classic Platter", price: 290 },
      { no: 28, name: "Masala Platter", price: 320 },
      { no: 29, name: "Thai Basil Platter", price: 360 },
      { no: 30, name: "Peri Peri Fire Platter", price: 380 },
      { no: 31, name: "Beef Platter", price: 400 },
    ],
  },
  {
    category: "Fried Rice",
    book: "F",
    uom: "Plate",
    dishes: [
      { no: 32, name: "Mixed Fried Rice", portion: "1:3", price: 550 },
      { no: 33, name: "Seafood Fried Rice", portion: "1:3", price: 590 },
      { no: 34, name: "Chicken Fried Rice", portion: "1:3", price: 400 },
      { no: 35, name: "Egg Fried Rice", price: both("1:1", "1:3", 150, 350) },
      { no: 36, name: "MarinoZZ Special Fried Rice", portion: "1:3", price: 580 },
    ],
  },
  {
    category: "Chicken",
    book: "F",
    uom: "Plate",
    dishes: [
      { no: 37, name: "Thai Fried Chicken", price: both("4 pcs", "8 pcs", 300, 570) },
      { no: 38, name: "Chicken Masala", portion: "6 pcs", price: 380 },
      { no: 39, name: "Chicken Chili Onion", portion: "1:3", price: 480 },
      { no: 40, name: "Chicken Sizzling", price: 590 },
    ],
  },
  {
    category: "Beef",
    book: "F",
    uom: "Plate",
    dishes: [
      { no: 41, name: "Beef Chili Onion", portion: "1:3", price: 550 },
      { no: 42, name: "Beef Masala", portion: "1:3", price: 580 },
      { no: 43, name: "Beef Sizzling", portion: "1:3", price: 620 },
    ],
  },
  {
    category: "Indian & Naan",
    book: "F",
    uom: "Pcs",
    dishes: [
      { no: 44, name: "Tandoori Chicken", price: 210 },
      { no: 45, name: "Mutton Rogan Josh", portion: "2 pcs", price: 380 },
      { no: 46, name: "Plain Naan", price: 60 },
      { no: 47, name: "Garlic Naan", price: 70 },
      { no: 48, name: "Butter Naan", price: 80 },
    ],
  },
  {
    category: "Fish",
    book: "F",
    uom: "Plate",
    dishes: [
      { no: 49, name: "Whole Fish BBQ", price: 1350 },
      { no: 50, name: "Spicy Steamed Whole Fish", price: 1350 },
      { no: 51, name: "Seafood Curry", price: both("1:1", "1:3", 500, 750) },
    ],
  },
  {
    category: "Vegetables",
    book: "F",
    uom: "Plate",
    dishes: [
      { no: 52, name: "Thai Mixed Vegetables", price: both("1:2", "1:3", 330, 480) },
      { no: 53, name: "Chicken Vegetables", price: both("1:2", "1:3", 229, 420) },
    ],
  },
  {
    category: "Biryani",
    book: "F",
    uom: "Plate",
    dishes: [
      { no: 54, name: "Bombay Biryani", price: 280 },
      { no: 55, name: "Hyderabadi Biryani", price: 420 },
    ],
  },
  {
    category: "Chowmein",
    book: "F",
    uom: "Plate",
    dishes: [
      { no: 56, name: "Chicken Chowmein", price: both("1:1", "1:3", 200, 450) },
      { no: 57, name: "MarinoZZ Special Chowmein", price: both("1:1", "1:3", 230, 540) },
      { no: 58, name: "Seafood Pad Thai", price: both("1:1", "1:3", 230, 540) },
    ],
  },
  {
    category: "Meat Box",
    book: "F",
    uom: "Box",
    dishes: [
      { no: 59, name: "Peri Peri Chicken Meat Box", price: 230 },
      { no: 60, name: "BBQ Chicken Meat Box", price: 220 },
    ],
  },
  {
    category: "Party Menu",
    book: "F",
    uom: "Set",
    dishes: [
      { no: 61, name: "Roast Platter", price: 580 },
      { no: 62, name: "Nabab Platter", price: 790 },
      { no: 63, name: "Utsab Platter", price: 820 },
      { no: 64, name: "Mehman Platter", price: 920 },
      { no: 65, name: "Rajokio Platter", price: 1020 },
    ],
  },
  {
    category: "Hot Coffee",
    book: "B",
    uom: "Cup",
    dishes: [
      { no: 1, name: "Espresso", price: both("Single", "Double", 140, 180) },
      { no: 2, name: "Americano", price: 170 },
      { no: 3, name: "Macchiato", price: 150 },
      { no: 4, name: "Cappuccino", price: 210 },
      { no: 5, name: "Caffè Latte", price: 210 },
      { no: 6, name: "Caffè Mocha", price: 240 },
    ],
  },
  {
    category: "Milkshakes",
    book: "B",
    uom: "Glass",
    dishes: [
      { no: 7, name: "Vanilla Milkshake", price: 190 },
      { no: 8, name: "Mango Milkshake", price: 190 },
      { no: 9, name: "Oreo Milkshake", price: 200 },
      { no: 10, name: "Strawberry Milkshake", price: 190 },
      { no: 11, name: "Oreo Nutella Milkshake", price: 250 },
      { no: 12, name: "Nutella Shake", price: 210 },
      { no: 13, name: "Afghani Shake", price: 350 },
      { no: 14, name: "Lassi", price: 120 },
    ],
  },
  {
    category: "Cold Coffee",
    book: "B",
    uom: "Glass",
    dishes: [
      { no: 15, name: "MarinoZZ Regular Cold Coffee", price: 90 },
      { no: 16, name: "MarinoZZ Chocolate Cold Coffee", price: 120 },
      { no: 17, name: "MarinoZZ Oreo Cold Coffee", price: 140 },
      { no: 18, name: "MarinoZZ Cashew Nut Cold Coffee", price: 160 },
      { no: 19, name: "Iced Latte", price: 240 },
    ],
  },
  {
    category: "Mocktail",
    book: "B",
    uom: "Glass",
    dishes: [
      { no: 20, name: "Virgin Mojito", price: 200 },
      { no: 21, name: "Orange Mojito", price: 210 },
      { no: 22, name: "Pineapple Mojito", price: 200 },
      { no: 23, name: "Strawberry Mojito", price: 200 },
      { no: 24, name: "Lychee Lemonade", price: 200 },
      { no: 25, name: "Blue Lagoon", price: 210 },
      { no: 26, name: "MarinoZZ Special Mocktail", price: 260 },
    ],
  },
  {
    category: "Fresh Juice",
    book: "B",
    uom: "Glass",
    dishes: [
      { no: 27, name: "Papaya Juice", price: 130 },
      { no: 28, name: "Mango Juice (Seasonal)", price: 150 },
      { no: 29, name: "Watermelon Juice (Seasonal)", price: 150 },
      { no: 30, name: "Apple Juice", price: 180 },
      { no: 31, name: "Orange Juice", price: 180 },
      { no: 32, name: "Pineapple Juice", price: 160 },
      { no: 33, name: "Pomegranate Juice", price: 250 },
      { no: 34, name: "Mint Lemonade", price: 180 },
      { no: 35, name: "Lemonade", price: 140 },
    ],
  },
  {
    category: "Dessert",
    book: "B",
    uom: "Pcs",
    dishes: [
      { no: 36, name: "Thai Tapioca Coconut", price: 180 },
      { no: 37, name: "Brownie", price: 140 },
      { no: 38, name: "Brownie with Ice Cream", price: 190 },
      { no: 39, name: "Faluda", price: 200 },
    ],
  },
  {
    category: "Beverage",
    book: "B",
    uom: "Pcs",
    dishes: [
      { no: 40, name: "Soft Drink", price: 30 },
      { no: 41, name: "Water (500 ml)", price: 20 },
    ],
  },
];

export interface MenuItemRow {
  category: string;
  code: string;
  name: string;
  uom: string;
  rate: number;
  imageUrl: string;
}

/** One row per item the POS sells: code MZ-F011-1 = food menu no. 11, first size. */
export function menuRows(menu: Section[] = MARINOZZ_MENU): MenuItemRow[] {
  const rows: MenuItemRow[] = [];
  for (const s of menu) {
    for (const d of s.dishes) {
      const base = `MZ-${s.book}${String(d.no).padStart(3, "0")}`;
      const imageUrl = `/menu-images/${base.toLowerCase()}.jpg`;
      if (typeof d.price === "number") {
        rows.push({ category: s.category, code: base, name: d.portion ? `${d.name} (${d.portion})` : d.name, uom: s.uom, rate: d.price, imageUrl });
      } else {
        d.price.forEach(([label, rate], i) => rows.push({ category: s.category, code: `${base}-${i + 1}`, name: `${d.name} (${label})`, uom: s.uom, rate, imageUrl }));
      }
    }
  }
  return rows;
}

const BUSINESS_UNIT = "Marinozz Group";
/** Adds the menu to the business unit. Safe to run again: items already there (same code) are only re-priced. */
export async function importMarinozzMenu(log: (line: string) => void = () => {}, opts: { dryRun?: boolean } = {}) {
  const prisma = db();
  const unit = await prisma.businessUnit.findFirst({ where: { name: BUSINESS_UNIT }, select: { id: true } });
  if (!unit) throw new Error(`Business unit "${BUSINESS_UNIT}" not found.`);
  const rows = menuRows();
  const summary = { categoriesCreated: 0, itemsCreated: 0, itemsUpdated: 0, itemsUnchanged: 0 };
  if (opts.dryRun) {
    log(`${rows.length} items in ${MARINOZZ_MENU.length} categories (dry run, nothing written)`);
    return summary;
  }

  const categoryId = new Map<string, string>();
  for (const s of MARINOZZ_MENU) {
    const found = await prisma.itemCategory.findFirst({ where: { businessUnitId: unit.id, parentId: null, name: s.category }, select: { id: true } });
    if (found) categoryId.set(s.category, found.id);
    else {
      const created = await prisma.itemCategory.create({ data: { businessUnitId: unit.id, name: s.category, level: 1 }, select: { id: true } });
      categoryId.set(s.category, created.id);
      summary.categoriesCreated += 1;
    }
  }

  for (const r of rows) {
    const existing = await prisma.item.findUnique({
      where: { businessUnitId_code: { businessUnitId: unit.id, code: r.code } },
      select: { id: true, name: true, salesRate: true, categoryId: true, uom: true, imageUrl: true },
    });
    const data = { name: r.name, uom: r.uom, salesRate: r.rate, vatPercent: 5, categoryId: categoryId.get(r.category) ?? null, itemType: "Service", imageUrl: r.imageUrl, isActive: true };
    if (!existing) {
      await prisma.item.create({ data: { ...data, businessUnitId: unit.id, code: r.code } });
      summary.itemsCreated += 1;
      log(`+ ${r.code}  ${r.name}  ${r.rate}`);
    } else if (existing.name !== r.name || Number(existing.salesRate) !== r.rate || existing.categoryId !== data.categoryId || existing.uom !== r.uom || existing.imageUrl !== data.imageUrl) {
      await prisma.item.update({ where: { id: existing.id }, data });
      summary.itemsUpdated += 1;
      log(`~ ${r.code}  ${r.name}  ${r.rate}`);
    } else summary.itemsUnchanged += 1;
  }
  return summary;
}

/**
 * Puts the ipos floor & table layout (4 floors, 34 tables) into the business unit, the way
 * POS Setup › Floor & Table saves it. Does nothing when the unit already has floors or tables.
 */
export async function seedMarinozzFloors(log: (line: string) => void = () => {}) {
  const { TEMPLATE_FLOORS, TEMPLATE_TABLES } = await import("@/features/pos/floor-template");
  const prisma = db();
  const unit = await prisma.businessUnit.findFirst({ where: { name: BUSINESS_UNIT }, select: { id: true } });
  if (!unit) throw new Error(`Business unit "${BUSINESS_UNIT}" not found.`);
  const have = await prisma.posSetupRecord.count({ where: { businessUnitId: unit.id, kind: { in: ["FLOOR", "TABLE"] } } });
  if (have > 0) {
    log(`${BUSINESS_UNIT} already has ${have} floor/table records: left unchanged.`);
    return { floors: 0, tables: 0 };
  }
  const rows = (kind: "FLOOR" | "TABLE", list: { id: string }[]) =>
    list.map(({ id, ...data }, sortOrder) => ({ businessUnitId: unit.id, kind, recordKey: id, sortOrder, data, createdBy: "menu-import", updatedBy: "menu-import" }));
  await prisma.$transaction([
    prisma.posSetupRecord.createMany({ data: rows("FLOOR", TEMPLATE_FLOORS) }),
    prisma.posSetupRecord.createMany({ data: rows("TABLE", TEMPLATE_TABLES) }),
  ]);
  log(`Added ${TEMPLATE_FLOORS.length} floors and ${TEMPLATE_TABLES.length} tables to ${BUSINESS_UNIT}.`);
  return { floors: TEMPLATE_FLOORS.length, tables: TEMPLATE_TABLES.length };
}
