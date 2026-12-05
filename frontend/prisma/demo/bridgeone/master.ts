/**
 * Master data for the customer demo ("BridgeOne Demo"). Every name, phone number,
 * NID and address here is made up. Written straight to the tables (like
 * prisma/seed.ts) on a freshly reset demo database.
 */
import * as argon2 from "argon2";
import { db } from "@/lib/prisma/client";
import { DEMO_LOGINS as SHARED_LOGINS } from "@/lib/demo";
import { DEMO_COMPANY } from "./guard";

/** Demo logins shown to prospects (see docs/demo-site.md). */
export const DEMO_LOGINS = {
  admin: SHARED_LOGINS[0],
} as const;

export interface DemoMaster {
  companyId: string;
  businessUnitId: string;
  offices: Record<"head" | "factory" | "sales" | "chattogram", { id: string; name: string }>;
  warehouses: Record<string, string>;
  adminUserId: string;
}

const OFFICES = [
  { key: "head", name: "Head Office", code: "HO", address: "House 12, Road 7, Gulshan-1, Dhaka-1212", warehouses: ["Head Office Store", "Asset Store HO"] },
  { key: "factory", name: "Gazipur Factory", code: "GF", address: "Plot 45, BSCIC Industrial Area, Konabari, Gazipur", warehouses: ["Material Store", "Finished Goods (FG) Store", "Packaging Store", "Maintenance Store"] },
  { key: "sales", name: "Central Sales Office", code: "CS", address: "Level 5, 88 Kazi Nazrul Islam Avenue, Karwan Bazar, Dhaka", warehouses: ["Dhaka Depot"] },
  { key: "chattogram", name: "Chattogram Depot", code: "CD", address: "22 Agrabad C/A, Chattogram", warehouses: ["Chattogram Depot Store"] },
] as const;

// ── Products ────────────────────────────────────────────────────────────────
const CATEGORIES = ["Snacks", "Beverages", "Biscuits", "Raw Materials", "Packaging", "Spare Parts"] as const;
type Cat = (typeof CATEGORIES)[number];
const ITEMS: { code: string; name: string; cat: Cat; type: string; uom: string; rate: number; mrp?: number; buy?: number; vat: number; sell: boolean; make?: boolean }[] = [
  { code: "FG-1001", name: "Crispy Potato Chips 40g", cat: "Snacks", type: "Finished Goods", uom: "Pcs", rate: 18, mrp: 20, vat: 15, sell: true, make: true },
  { code: "FG-1002", name: "Masala Chanachur 150g", cat: "Snacks", type: "Finished Goods", uom: "Pcs", rate: 45, mrp: 50, vat: 15, sell: true, make: true },
  { code: "FG-1003", name: "Corn Puffs 25g", cat: "Snacks", type: "Finished Goods", uom: "Pcs", rate: 9, mrp: 10, vat: 15, sell: true, make: true },
  { code: "FG-1004", name: "Mango Juice 250ml", cat: "Beverages", type: "Finished Goods", uom: "Pcs", rate: 27, mrp: 30, vat: 15, sell: true, make: true },
  { code: "FG-1005", name: "Orange Drink 500ml", cat: "Beverages", type: "Finished Goods", uom: "Pcs", rate: 40, mrp: 45, vat: 15, sell: true, make: true },
  { code: "FG-1006", name: "Butter Cookies 200g", cat: "Biscuits", type: "Finished Goods", uom: "Pcs", rate: 72, mrp: 80, vat: 15, sell: true, make: true },
  { code: "FG-1007", name: "Cream Crackers 120g", cat: "Biscuits", type: "Finished Goods", uom: "Pcs", rate: 32, mrp: 35, vat: 15, sell: true, make: true },
  { code: "FG-1008", name: "Lemon Soda 250ml Can", cat: "Beverages", type: "Finished Goods", uom: "Pcs", rate: 36, mrp: 40, vat: 15, sell: true, make: true },
  { code: "RM-2001", name: "Potato Flakes", cat: "Raw Materials", type: "Raw Material", uom: "Kg", rate: 0, buy: 185, vat: 0, sell: false },
  { code: "RM-2002", name: "Wheat Flour", cat: "Raw Materials", type: "Raw Material", uom: "Kg", rate: 0, buy: 62, vat: 0, sell: false },
  { code: "RM-2003", name: "Refined Sugar", cat: "Raw Materials", type: "Raw Material", uom: "Kg", rate: 0, buy: 140, vat: 0, sell: false },
  { code: "RM-2004", name: "Palm Oil", cat: "Raw Materials", type: "Raw Material", uom: "Ltr", rate: 0, buy: 165, vat: 0, sell: false },
  { code: "RM-2005", name: "Mango Pulp", cat: "Raw Materials", type: "Raw Material", uom: "Kg", rate: 0, buy: 220, vat: 0, sell: false },
  { code: "RM-2006", name: "Corn Grits", cat: "Raw Materials", type: "Raw Material", uom: "Kg", rate: 0, buy: 75, vat: 0, sell: false },
  { code: "RM-2007", name: "Spice Mix", cat: "Raw Materials", type: "Raw Material", uom: "Kg", rate: 0, buy: 480, vat: 0, sell: false },
  { code: "RM-2008", name: "Butter", cat: "Raw Materials", type: "Raw Material", uom: "Kg", rate: 0, buy: 950, vat: 0, sell: false },
  { code: "PM-3001", name: "Printed Laminated Pouch", cat: "Packaging", type: "Packaging Material", uom: "Pcs", rate: 0, buy: 1.8, vat: 0, sell: false },
  { code: "PM-3002", name: "PET Bottle 500ml", cat: "Packaging", type: "Packaging Material", uom: "Pcs", rate: 0, buy: 6.5, vat: 0, sell: false },
  { code: "PM-3003", name: "Corrugated Carton (24 pcs)", cat: "Packaging", type: "Packaging Material", uom: "Pcs", rate: 0, buy: 38, vat: 0, sell: false },
  { code: "SP-4001", name: "Conveyor Belt 2m", cat: "Spare Parts", type: "Spare Parts", uom: "Pcs", rate: 0, buy: 12500, vat: 0, sell: false },
  { code: "SP-4002", name: "Sealing Jaw Heater", cat: "Spare Parts", type: "Spare Parts", uom: "Pcs", rate: 0, buy: 4200, vat: 0, sell: false },
];

// ── People (all fictional) ──────────────────────────────────────────────────
const FIRST = ["Rahim", "Karim", "Nusrat", "Tanvir", "Farzana", "Sabbir", "Mehedi", "Sharmin", "Arif", "Rumana", "Imran", "Sadia", "Jahid", "Tania", "Rakib", "Nadia", "Shakil", "Mitu", "Habib", "Lamia", "Sohel", "Riya", "Fahim", "Anika", "Kamal", "Shirin", "Masud", "Popy", "Nayeem", "Sumaiya", "Rashed", "Moumita", "Asif", "Jannat", "Rony", "Tasnim"];
const LAST = ["Hossain", "Ahmed", "Islam", "Rahman", "Chowdhury", "Akter", "Khan", "Sarker", "Uddin", "Begum", "Talukder", "Mia"];
const FEMALE = new Set(["Nusrat", "Farzana", "Sharmin", "Rumana", "Sadia", "Tania", "Nadia", "Mitu", "Lamia", "Riya", "Anika", "Shirin", "Popy", "Sumaiya", "Moumita", "Jannat", "Tasnim"]);
const STAFF: { office: keyof DemoMaster["offices"]; designation: string; department: string; section?: string; type: string }[] = [
  { office: "head", designation: "Managing Director", department: "Management", type: "Full Time" },
  { office: "head", designation: "Head of Finance", department: "Accounts & Finance", type: "Full Time" },
  { office: "head", designation: "Senior Accountant", department: "Accounts & Finance", type: "Full Time" },
  { office: "head", designation: "Accounts Officer", department: "Accounts & Finance", type: "Full Time" },
  { office: "head", designation: "HR Manager", department: "Human Resources", type: "Full Time" },
  { office: "head", designation: "HR Executive", department: "Human Resources", type: "Full Time" },
  { office: "head", designation: "Procurement Manager", department: "Supply Chain", type: "Full Time" },
  { office: "head", designation: "Procurement Executive", department: "Supply Chain", type: "Full Time" },
  { office: "head", designation: "IT Officer", department: "IT", type: "Full Time" },
  { office: "head", designation: "Admin Officer", department: "Administration", type: "Full Time" },
  { office: "factory", designation: "Factory Manager", department: "Production", section: "Snacks Line", type: "Full Time" },
  { office: "factory", designation: "Production Supervisor", department: "Production", section: "Snacks Line", type: "Full Time" },
  { office: "factory", designation: "Production Supervisor", department: "Production", section: "Beverage Line", type: "Full Time" },
  { office: "factory", designation: "Machine Operator", department: "Production", section: "Snacks Line", type: "Full Time" },
  { office: "factory", designation: "Machine Operator", department: "Production", section: "Snacks Line", type: "Full Time" },
  { office: "factory", designation: "Machine Operator", department: "Production", section: "Beverage Line", type: "Full Time" },
  { office: "factory", designation: "Machine Operator", department: "Production", section: "Biscuit Line", type: "Probation" },
  { office: "factory", designation: "Quality Control Officer", department: "Quality Control", type: "Full Time" },
  { office: "factory", designation: "Store Keeper", department: "Store", type: "Full Time" },
  { office: "factory", designation: "Maintenance Engineer", department: "Maintenance", type: "Full Time" },
  { office: "factory", designation: "Helper", department: "Production", section: "Biscuit Line", type: "Day Basis" },
  { office: "factory", designation: "Security Guard", department: "Administration", type: "Contractual" },
  { office: "sales", designation: "National Sales Manager", department: "Sales", section: "National", type: "Full Time" },
  { office: "sales", designation: "Regional Sales Manager", department: "Sales", section: "Dhaka Region", type: "Full Time" },
  { office: "sales", designation: "Regional Sales Manager", department: "Sales", section: "Chattogram Region", type: "Full Time" },
  { office: "sales", designation: "Territory Sales Manager", department: "Sales", section: "Dhaka North", type: "Full Time" },
  { office: "sales", designation: "Territory Sales Manager", department: "Sales", section: "Dhaka South", type: "Full Time" },
  { office: "sales", designation: "Sales Representative", department: "Sales", section: "Dhaka North", type: "Probation" },
  { office: "sales", designation: "Sales Representative", department: "Sales", section: "Dhaka North", type: "Full Time" },
  { office: "sales", designation: "Sales Representative", department: "Sales", section: "Dhaka South", type: "Full Time" },
  { office: "sales", designation: "Sales Representative", department: "Sales", section: "Dhaka South", type: "Probation" },
  { office: "sales", designation: "Marketing Executive", department: "Marketing", type: "Full Time" },
  { office: "chattogram", designation: "Depot In-Charge", department: "Distribution", type: "Full Time" },
  { office: "chattogram", designation: "Sales Representative", department: "Sales", section: "Chattogram Region", type: "Full Time" },
  { office: "chattogram", designation: "Delivery Driver", department: "Distribution", type: "Full Time" },
  { office: "chattogram", designation: "Delivery Driver", department: "Distribution", type: "Contractual" },
];

const CUSTOMERS: { name: string; area: string; group: string; type?: "GENERAL" | "CORPORATE" | "DEALER"; limit: number; days: number; distributor?: boolean }[] = [
  { name: "Shapla Distribution", area: "Mirpur, Dhaka", group: "Dhaka Region", limit: 800000, days: 30, distributor: true },
  { name: "Padma Traders", area: "Uttara, Dhaka", group: "Dhaka Region", limit: 500000, days: 21, distributor: true },
  { name: "Meghna Enterprise", area: "Motijheel, Dhaka", group: "Dhaka Region", limit: 450000, days: 15 },
  { name: "Jamuna Store", area: "Dhanmondi, Dhaka", group: "Dhaka Region", limit: 150000, days: 7 },
  { name: "Karnaphuli Agency", area: "Agrabad, Chattogram", group: "Chattogram Region", limit: 600000, days: 30, distributor: true },
  { name: "Sea Breeze Mart", area: "GEC Circle, Chattogram", group: "Chattogram Region", limit: 200000, days: 15 },
  { name: "Green Valley Super Shop", area: "Gulshan, Dhaka", group: "Modern Trade", limit: 350000, days: 30 },
  { name: "City Fresh Hypermarket", area: "Banani, Dhaka", group: "Modern Trade", limit: 700000, days: 45 },
  { name: "Sylhet Food Corner", area: "Zindabazar, Sylhet", group: "Sylhet Region", limit: 250000, days: 21 },
  { name: "Rupsha Wholesale", area: "Khulna Sadar, Khulna", group: "Khulna Region", limit: 300000, days: 21, distributor: true },
];

const SUPPLIERS = [
  { name: "Delta Agro Foods Ltd", type: "LOCAL", contact: "Mahbub Alam", area: "Tejgaon, Dhaka" },
  { name: "Golden Grain Flour Mills", type: "LOCAL", contact: "Nazmul Huda", area: "Narayanganj" },
  { name: "Sunrise Packaging Ltd", type: "LOCAL", contact: "Farhana Yeasmin", area: "Savar, Dhaka" },
  { name: "Bay Edible Oil Refinery", type: "LOCAL", contact: "Shafiqul Bari", area: "Chattogram" },
  { name: "Asia Pulp & Juice Co.", type: "FOREIGN", contact: "Export Desk", area: "Chennai, India" },
  { name: "Prime Engineering Works", type: "LOCAL", contact: "Abdul Kader", area: "Dholaikhal, Dhaka" },
];

const pick = <T,>(list: readonly T[], i: number) => list[i % list.length];
const phone = (n: number) => `0171${String(5000000 + n).padStart(7, "0")}`;

export async function seedDemoMaster(log: (line: string) => void): Promise<DemoMaster> {
  const prisma = db();

  const company = await prisma.company.create({
    data: { name: DEMO_COMPANY, address: "House 12, Road 7, Gulshan-1, Dhaka-1212", email: "hello@demo.bridgeone.example" },
  });
  const bu = await prisma.businessUnit.create({
    data: {
      companyId: company.id,
      name: "BridgeOne Demo Foods",
      address: "House 12, Road 7, Gulshan-1, Dhaka-1212, Bangladesh",
      contactNumber: "01700000000",
      email: "hello@demo.bridgeone.example",
      dateFormat: "DD_MM_YYYY_DASH",
    },
  });

  const offices = {} as DemoMaster["offices"];
  const warehouses: Record<string, string> = {};
  for (const o of OFFICES) {
    const office = await prisma.office.create({
      data: { businessUnitId: bu.id, name: o.name, code: o.code, address: o.address, phone: "01700000000", binNumber: "000000000-0101" },
    });
    offices[o.key] = { id: office.id, name: office.name };
    for (const w of o.warehouses) {
      const wh = await prisma.warehouse.create({ data: { officeId: office.id, name: w } });
      warehouses[w] = wh.id;
    }
  }
  log(`Company ${company.name}: ${OFFICES.length} offices, ${Object.keys(warehouses).length} warehouses.`);

  // ── Logins ──
  const admin = await prisma.user.create({
    data: {
      name: DEMO_LOGINS.admin.name,
      phone: DEMO_LOGINS.admin.phone,
      passwordHash: await argon2.hash(DEMO_LOGINS.admin.password, { type: argon2.argon2id }),
      role: "ADMINISTRATOR",
      isMaster: true,
      erpAccess: true,
      allBusinessUnits: true,
      allOffices: true,
      allWarehouses: true,
    },
  });

  // ── Item master ──
  const categoryIds = {} as Record<Cat, string>;
  for (const name of CATEGORIES) {
    categoryIds[name] = (await prisma.itemCategory.create({ data: { businessUnitId: bu.id, name, level: 1 } })).id;
  }
  await prisma.item.createMany({
    data: ITEMS.map((i) => ({
      businessUnitId: bu.id,
      code: i.code,
      name: i.name,
      uom: i.uom,
      itemType: i.type,
      categoryId: categoryIds[i.cat],
      salesRate: i.rate,
      mrp: i.mrp ?? null,
      dealerPrice: i.sell ? Math.round(i.rate * 0.92 * 100) / 100 : null,
      tradingPrice: i.sell ? i.rate : null,
      purchasePrice: i.buy ?? null,
      vatPercent: i.vat,
      brand: i.sell ? "BridgeOne Foods" : null,
      barcode: i.sell ? `8941000${i.code.slice(3)}` : null,
      canBeSold: i.sell,
      canBePurchased: !i.sell,
      canBeProduced: Boolean(i.make),
    })),
  });
  log(`Items: ${ITEMS.length} in ${CATEGORIES.length} categories.`);

  // ── Employees ──
  const today = new Date();
  const employees: { id: string; name: string; code: string; office: keyof DemoMaster["offices"]; designation: string }[] = [];
  for (let i = 0; i < STAFF.length; i++) {
    const s = STAFF[i];
    const first = pick(FIRST, i);
    const name = `${first} ${pick(LAST, i * 7 + 3)}`;
    const code = `D${String(1001 + i)}`;
    const joined = new Date(Date.UTC(today.getUTCFullYear() - 1 - (i % 4), (i * 5) % 12, 1 + (i % 27)));
    const born = new Date(Date.UTC(1975 + (i * 3) % 25, (i * 7) % 12, 1 + (i * 11) % 27));
    const supervisorIdx = s.office === "factory" ? 10 : s.office === "sales" ? 22 : s.office === "chattogram" ? 24 : 0;
    const e = await prisma.employee.create({
      data: {
        officeId: offices[s.office].id,
        employeeCode: code,
        attendanceId: String(1001 + i),
        name,
        designation: s.designation,
        department: s.department,
        departmentSection: s.section ?? null,
        employeeType: s.type,
        joiningDate: joined,
        confirmationDate: s.type === "Full Time" ? new Date(joined.getTime() + 180 * 86400000) : null,
        mobile: phone(i + 1),
        email: `${first.toLowerCase()}.${code.toLowerCase()}@demo.bridgeone.example`,
        gender: FEMALE.has(first) ? "Female" : "Male",
        religion: i % 9 === 4 ? "Hindu" : "Islam",
        bloodGroup: pick(["A+", "B+", "O+", "AB+", "O-", "B-"], i),
        dateOfBirth: born,
        fathersName: `${pick(FIRST.filter((f) => !FEMALE.has(f)), i + 5)} ${pick(LAST, i * 7 + 3)}`,
        mothersName: `${pick([...FEMALE], i + 2)} Begum`,
        nidNumber: String(9000000000 + i * 13),
        presentAddress: pick(["Mirpur-10, Dhaka", "Uttara Sector 7, Dhaka", "Konabari, Gazipur", "Agrabad, Chattogram", "Mohammadpur, Dhaka"], i),
        permanentAddress: pick(["Sadar, Mymensingh", "Sadar, Bogura", "Sadar, Cumilla", "Sadar, Rangpur", "Sadar, Jessore"], i),
        supervisor: i === supervisorIdx || i === 0 ? null : employees[supervisorIdx] ? `${employees[supervisorIdx].name} (${employees[supervisorIdx].code})` : null,
        isSR: s.designation === "Sales Representative",
        isUser: i === 0,
        userId: i === 0 ? admin.id : null,
        isActive: true,
      },
    });
    employees.push({ id: e.id, name, code, office: s.office, designation: s.designation });
  }
  log(`Employees: ${employees.length}.`);

  // ── Sales force, customers, suppliers ──
  const salesPeople = [];
  for (const e of employees.filter((x) => /Sales (Representative|Manager)/.test(x.designation))) {
    salesPeople.push(await prisma.salesPerson.create({
      data: { businessUnitId: bu.id, code: e.code, name: e.name, designation: e.designation, phone: phone(Number(e.code.slice(1)) - 1000) },
    }));
  }
  const groups: Record<string, string> = {};
  for (const g of [...new Set(CUSTOMERS.map((c) => c.group))]) {
    groups[g] = (await prisma.customerGroup.create({ data: { businessUnitId: bu.id, name: g } })).id;
  }
  for (let i = 0; i < CUSTOMERS.length; i++) {
    const c = CUSTOMERS[i];
    await prisma.customer.create({
      data: {
        businessUnitId: bu.id,
        code: `C-${String(5001 + i)}`,
        name: c.name,
        address: c.area,
        phone: `0181${String(2000000 + i * 37).padStart(7, "0")}`,
        contactPerson: `${pick(FIRST, i + 11)} ${pick(LAST, i + 4)}`,
        customerGroupId: groups[c.group],
        officeId: c.group === "Chattogram Region" ? offices.chattogram.id : offices.sales.id,
        creditDays: c.days,
        creditLimit: c.limit,
        isDistributor: Boolean(c.distributor),
        customerType: c.distributor ? "DISTRIBUTOR" : "GENERAL",
        salesPersonId: salesPeople.length ? pick(salesPeople, i).id : null,
        isActive: true,
      },
    });
  }
  for (let i = 0; i < SUPPLIERS.length; i++) {
    const s = SUPPLIERS[i];
    await prisma.supplier.create({
      data: {
        businessUnitId: bu.id,
        code: `S-${String(7001 + i)}`,
        name: s.name,
        type: s.type,
        contactPerson: s.contact,
        address: s.area,
        phone: `0191${String(3000000 + i * 41).padStart(7, "0")}`,
        officeId: offices.head.id,
        creditDays: 30,
        isForeign: s.type === "FOREIGN",
        isActive: true,
      },
    });
  }
  for (const reason of ["Damaged", "Expired", "Wrong Item", "Short Shelf Life"]) {
    await prisma.salesReturnReason.create({ data: { businessUnitId: bu.id, name: reason } });
  }
  log(`Sales force ${salesPeople.length}, customers ${CUSTOMERS.length}, suppliers ${SUPPLIERS.length}.`);

  // ── Production setup ──
  for (const name of ["Mixing", "Frying", "Baking", "Filling", "Packing"]) {
    await prisma.productionWorkCenterType.create({ data: { businessUnitId: bu.id, name } });
  }
  const dept = await prisma.productionDepartment.create({ data: { businessUnitId: bu.id, name: "Production" } });
  for (const name of ["Snacks Line", "Beverage Line", "Biscuit Line"]) {
    await prisma.productionDepartmentSection.create({ data: { departmentId: dept.id, name } });
  }

  return { companyId: company.id, businessUnitId: bu.id, offices, warehouses, adminUserId: admin.id };
}
