/**
 * The floor & table layout of the restaurant as set up on ipos.ibos.io (Marinozz).
 * POS Setup › Floor & Table "Refresh" loads it, and `npm run menu:marinozz -- floors` seeds it.
 */

export interface TemplateFloor {
  id: string;
  officeName: string;
  floorName: string;
  capacity: number;
  tableCount: number;
  status: "Active" | "Inactive";
}

export interface TemplateTable {
  id: string;
  floorId: string;
  floorName: string;
  tableName: string;
  capacity: number;
  status: "Available" | "Occupied" | "Reserved";
  isActive: boolean;
}

/** Template layout the "load template" button fills in (never loaded on its own). */
export const TEMPLATE_FLOORS: TemplateFloor[] = [
  {
    id: "fl-1",
    officeName: "Marinozz",
    floorName: "HALLROOM",
    capacity: 46,
    tableCount: 14,
    status: "Active",
  },
  {
    id: "fl-2",
    officeName: "Marinozz",
    floorName: "VIP",
    capacity: 22,
    tableCount: 6,
    status: "Active",
  },
  {
    id: "fl-3",
    officeName: "Marinozz",
    floorName: "OUTDOOR",
    capacity: 40,
    tableCount: 10,
    status: "Active",
  },
  {
    id: "fl-4",
    officeName: "Marinozz",
    floorName: "ROOF TOP",
    capacity: 14,
    tableCount: 4,
    status: "Active",
  },
];

/** The tables as laid out on ipos.ibos.io (floor, name, seats), in the order they are shown. */
const TEMPLATE_LAYOUT: { floorId: string; floorName: string; tables: [string, number][] }[] = [
  { floorId: "fl-4", floorName: "ROOF TOP", tables: [["TABLE-1", 4], ["LKNKJN", 4], ["TABLE-6", 4], ["5", 2]] },
  {
    floorId: "fl-1",
    floorName: "HALLROOM",
    tables: [
      ["TABLE-2", 4], ["TABLE-1", 4], ["TABLE-3", 4], ["TABLE-4", 4], ["MHYUGYCVGTH", 4], ["TABLE-6", 4], ["TABLE-7", 2],
      ["TABLE-8", 2], ["TABLE-9", 2], ["TABLE-10", 2], ["TABLE-11", 2], ["TABLE-12", 10], ["TABLE-13", 1], ["TABLE-14", 1],
    ],
  },
  { floorId: "fl-3", floorName: "OUTDOOR", tables: Array.from({ length: 10 }, (_, i): [string, number] => [`TABLE-${i + 1}`, 4]) },
  { floorId: "fl-2", floorName: "VIP", tables: [["TABLE-1", 4], ["TABLE-2", 4], ["TABLE-3", 4], ["TABLE-4", 4], ["TABLE-5", 4], ["13216", 2]] },
];

export const TEMPLATE_TABLES: TemplateTable[] = TEMPLATE_LAYOUT.flatMap((f) =>
  f.tables.map(([tableName, capacity], i) => ({
    id: `tb-${f.floorId}-${i + 1}`,
    floorId: f.floorId,
    floorName: f.floorName,
    tableName,
    capacity,
    status: "Available" as const,
    isActive: true,
  })),
);
