/**
 * Asset Management demo for "BridgeOne Demo": categories, locations, a register
 * of office and factory assets with depreciation to date, assignments to staff,
 * and maintenance work orders (open and completed). Asset screens run through
 * route handlers, so this writes the tables directly, like master.ts.
 */
import { db } from "@/lib/prisma/client";
import type { DemoMaster } from "./master";

const BY = "Demo Asset Officer";
const utc = (s: string) => new Date(`${s}T00:00:00Z`);

const CATEGORIES = [
  { code: "IT", name: "IT Equipment", life: 3, rate: 33.33 },
  { code: "FUR", name: "Furniture & Fixtures", life: 8, rate: 12.5 },
  { code: "MCH", name: "Plant & Machinery", life: 10, rate: 10 },
  { code: "VEH", name: "Vehicles", life: 6, rate: 16.67 },
  { code: "OFE", name: "Office Equipment", life: 5, rate: 20 },
];

const ASSETS: { name: string; cat: string; office: keyof DemoMaster["offices"]; loc: string; cost: number; yearsAgo: number; brand?: string; model?: string; assignTo?: string }[] = [
  { name: "Laptop - Finance", cat: "IT", office: "head", loc: "HO-3F", cost: 125000, yearsAgo: 1, brand: "Dell", model: "Latitude 5440", assignTo: "Head of Finance" },
  { name: "Laptop - HR", cat: "IT", office: "head", loc: "HO-3F", cost: 98000, yearsAgo: 2, brand: "Lenovo", model: "ThinkPad E14", assignTo: "HR Manager" },
  { name: "Desktop - Accounts", cat: "IT", office: "head", loc: "HO-3F", cost: 72000, yearsAgo: 2, brand: "HP", model: "ProDesk 400", assignTo: "Senior Accountant" },
  { name: "Network Server", cat: "IT", office: "head", loc: "HO-SRV", cost: 420000, yearsAgo: 1, brand: "Dell", model: "PowerEdge T350" },
  { name: "Conference Table (12 seat)", cat: "FUR", office: "head", loc: "HO-CONF", cost: 185000, yearsAgo: 3 },
  { name: "Executive Chairs (set of 10)", cat: "FUR", office: "head", loc: "HO-CONF", cost: 150000, yearsAgo: 3 },
  { name: "Photocopier", cat: "OFE", office: "head", loc: "HO-3F", cost: 210000, yearsAgo: 2, brand: "Canon", model: "iR 2625" },
  { name: "Potato Chips Fryer Line", cat: "MCH", office: "factory", loc: "GF-L1", cost: 6800000, yearsAgo: 2, brand: "Heat and Control", model: "PC-500" },
  { name: "Juice Filling Machine", cat: "MCH", office: "factory", loc: "GF-L2", cost: 4200000, yearsAgo: 1, brand: "Krones", model: "Modulfill" },
  { name: "Biscuit Tunnel Oven", cat: "MCH", office: "factory", loc: "GF-L3", cost: 5500000, yearsAgo: 4, brand: "Baker Perkins" },
  { name: "Pouch Packing Machine", cat: "MCH", office: "factory", loc: "GF-L1", cost: 1350000, yearsAgo: 2, brand: "Rovema" },
  { name: "Diesel Generator 250 kVA", cat: "MCH", office: "factory", loc: "GF-UTIL", cost: 2900000, yearsAgo: 3, brand: "Cummins" },
  { name: "Delivery Van (Dhaka Metro)", cat: "VEH", office: "sales", loc: "CS-YARD", cost: 3200000, yearsAgo: 2, brand: "Toyota", model: "HiAce", assignTo: "Delivery Driver" },
  { name: "Covered Truck 3 Ton", cat: "VEH", office: "chattogram", loc: "CD-YARD", cost: 4100000, yearsAgo: 1, brand: "Tata", model: "LPT 1109", assignTo: "Delivery Driver" },
  { name: "Motorcycle - Sales", cat: "VEH", office: "sales", loc: "CS-YARD", cost: 210000, yearsAgo: 1, brand: "Honda", model: "CB Hornet", assignTo: "Territory Sales Manager" },
];

export async function seedDemoAssets(master: DemoMaster, today: string, log: (line: string) => void) {
  const prisma = db();
  const bu = master.businessUnitId;

  const cats: Record<string, { id: string; life: number; rate: number; name: string }> = {};
  for (const c of CATEGORIES) {
    const row = await prisma.assetCategory.create({ data: { businessUnitId: bu, code: c.code, name: c.name, usefulLifeYears: c.life, depreciationRate: c.rate, salvagePercent: 5 } });
    cats[c.code] = { id: row.id, life: c.life, rate: c.rate, name: c.name };
  }
  const LOCS: [string, keyof DemoMaster["offices"], string, string?][] = [
    ["HO-3F", "head", "Head Office - 3rd Floor", "3"], ["HO-SRV", "head", "Head Office - Server Room", "3"], ["HO-CONF", "head", "Head Office - Conference Room", "4"],
    ["GF-L1", "factory", "Factory - Snacks Line"], ["GF-L2", "factory", "Factory - Beverage Line"], ["GF-L3", "factory", "Factory - Biscuit Line"], ["GF-UTIL", "factory", "Factory - Utility Block"],
    ["CS-YARD", "sales", "Sales Office - Vehicle Yard"], ["CD-YARD", "chattogram", "Chattogram Depot - Yard"],
  ];
  const locs: Record<string, { id: string; name: string }> = {};
  for (const [code, office, name, floor] of LOCS) {
    const row = await prisma.assetLocation.create({ data: { businessUnitId: bu, officeId: master.offices[office].id, code, name, floor: floor ?? null } });
    locs[code] = { id: row.id, name };
  }

  const staff = await prisma.employee.findMany({ where: { office: { businessUnitId: bu } }, select: { id: true, name: true, designation: true, department: true }, orderBy: { employeeCode: "asc" } });
  const used = new Set<string>();
  const holder = (designation: string) => {
    const e = staff.find((s) => s.designation === designation && !used.has(s.id)) ?? staff.find((s) => s.designation === designation);
    if (e) used.add(e.id);
    return e;
  };
  const suppliers = await prisma.supplier.findMany({ where: { businessUnitId: bu }, select: { id: true, name: true } });
  const engineering = suppliers.find((s) => /Engineering/.test(s.name));

  const now = utc(today);
  const created: { id: string; tag: string; name: string; cat: string }[] = [];
  for (const [i, a] of ASSETS.entries()) {
    const cat = cats[a.cat];
    const bought = new Date(Date.UTC(now.getUTCFullYear() - a.yearsAgo, (now.getUTCMonth() + 12 - 2 - i) % 12, 10));
    const salvage = Math.round(a.cost * 0.05);
    const months = Math.max(0, (now.getUTCFullYear() - bought.getUTCFullYear()) * 12 + now.getUTCMonth() - bought.getUTCMonth());
    const accumulated = Math.min(a.cost - salvage, Math.round(((a.cost - salvage) / (cat.life * 12)) * months));
    const custodian = a.assignTo ? holder(a.assignTo) : undefined;
    const tag = `${a.cat}-${String(1001 + i)}`;
    const asset = await prisma.asset.create({
      data: {
        businessUnitId: bu, officeId: master.offices[a.office].id, department: custodian?.department ?? null, assetTag: tag, assetName: a.name, categoryId: cat.id,
        brand: a.brand ?? null, model: a.model ?? null, serialNumber: `SN-${tag}-${(i * 7919) % 100000}`, barcode: tag, locationId: locs[a.loc].id,
        custodianEmployeeId: custodian?.id ?? null, custodianName: custodian?.name ?? null,
        supplierId: a.cat === "MCH" ? engineering?.id ?? null : null, supplierName: a.cat === "MCH" ? engineering?.name ?? null : null,
        purchaseDate: bought, capitalizationDate: bought, availableForUseDate: bought, purchaseCost: a.cost, capitalizedCost: a.cost, salvageValue: salvage,
        usefulLifeYears: cat.life, depreciationRate: cat.rate, accumulatedDepreciation: accumulated, netBookValue: a.cost - accumulated,
        warrantyProvider: a.brand ?? null, warrantyStartDate: bought, warrantyExpiryDate: new Date(Date.UTC(bought.getUTCFullYear() + (a.cat === "MCH" ? 2 : 1), bought.getUTCMonth(), bought.getUTCDate())),
        insuranceProvider: a.cat === "VEH" || a.cat === "MCH" ? "Demo General Insurance Co." : null, insurancePolicyNo: a.cat === "VEH" || a.cat === "MCH" ? `POL-${tag}` : null,
        allocationStatus: custodian ? "ASSIGNED" : "AVAILABLE", physicalCondition: i % 6 === 5 ? "FAIR" : "GOOD", createdBy: BY,
      },
    });
    if (custodian) {
      await prisma.assetAssignment.create({
        data: { businessUnitId: bu, assetId: asset.id, employeeId: custodian.id, employeeName: custodian.name, department: custodian.department, locationId: locs[a.loc].id, locationName: locs[a.loc].name, assignedDate: bought, acknowledged: true, accessories: a.cat === "IT" ? "Charger, bag" : null, createdBy: BY },
      });
    }
    created.push({ id: asset.id, tag, name: a.name, cat: a.cat });
  }

  const machines = created.filter((c) => c.cat === "MCH");
  const day = (offset: number) => { const d = new Date(now); d.setUTCDate(d.getUTCDate() + offset); return d; };
  const orders = [
    { a: machines[0], type: "PREVENTIVE", problem: "Monthly fryer oil filter and belt inspection", status: "COMPLETED", at: -20, done: -20, labor: 4500, parts: 12000, down: 3 },
    { a: machines[2], type: "CORRECTIVE", problem: "Oven zone 3 temperature fluctuating", status: "COMPLETED", at: -12, done: -10, labor: 9000, parts: 38500, down: 14 },
    { a: machines[3], type: "CORRECTIVE", problem: "Sealing jaw not heating evenly", status: "IN_PROGRESS", at: -2, done: null, labor: 0, parts: 4200, down: 6 },
    { a: machines[4], type: "PREVENTIVE", problem: "250-hour generator service", status: "OPEN", at: 3, done: null, labor: 0, parts: 0, down: 0 },
  ];
  for (const [i, o] of orders.entries()) {
    await prisma.assetMaintenance.create({
      data: {
        businessUnitId: bu, workOrderNo: `WO-DEMO-${String(i + 1).padStart(4, "0")}`, assetId: o.a.id, assetTag: o.a.tag, assetName: o.a.name, maintenanceType: o.type, problemDescription: o.problem,
        assignedTechnician: "Maintenance Engineer", serviceVendor: engineering?.name ?? null, scheduledDate: day(o.at), completionDate: o.done === null ? null : day(o.done),
        laborCost: o.labor, partsCost: o.parts, totalCost: o.labor + o.parts, downtimeHours: o.down, status: o.status,
        serviceReport: o.status === "COMPLETED" ? "Work completed and machine tested under load." : null, createdBy: BY,
      },
    });
  }
  log(`Assets: ${created.length} in ${CATEGORIES.length} categories across ${LOCS.length} locations; ${orders.length} maintenance work orders.`);
}
