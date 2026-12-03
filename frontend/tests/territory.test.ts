import ExcelJS from "exceljs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: testPrisma };
});
import { createBusinessUnit } from "@/features/configuration/business-config/company-profile/server/business-unit.service";
import { saveCompany } from "@/features/configuration/business-config/company-profile/server/company.service";
import { createOffice } from "@/features/configuration/business-config/company-profile/server/office.service";
import { exportTree, importCustomers, importTree } from "@/features/configuration/sales-config/territory/server/territory-files";
import {
  filterByLayerSelection,
  optionsForLayer,
  sanitizeLayerFilter,
  selectLayerFilter,
} from "@/features/configuration/sales-config/territory/lib/table-filter";
import {
  addLayer,
  assignEmployees,
  createNode,
  deleteLayer,
  deleteNode,
  employeeOptions,
  getTree,
  listAssignments,
  removeAssignment,
  territoryCustomerGroups,
  territoryCustomers,
  updateLayer,
  updateAssignment,
  updateNode,
} from "@/features/configuration/sales-config/territory/server/territory.service";
import { AppError } from "@/lib/api/errors";
import { adminActor, businessUnitInput, companyInput, officeInput, scopedActor } from "./helpers/fixtures";
import { resetTestDb, startTestDb, stopTestDb, testPrisma } from "./helpers/test-db";

let unitId: string;
let officeId: string;

beforeAll(async () => {
  await startTestDb();
});
afterAll(async () => {
  await stopTestDb();
});
beforeEach(async () => {
  await resetTestDb();
  await saveCompany(adminActor, companyInput);
  unitId = (await createBusinessUnit(adminActor, businessUnitInput)).id;
  officeId = (await createOffice(adminActor, unitId, officeInput)).id;
});

/** National → Division → Territory chain; returns the node ids. */
async function chain() {
  const national = await createNode(adminActor, { businessUnitId: unitId, parentId: "", code: "BD", name: "Bangladesh" });
  const region = await createNode(adminActor, { businessUnitId: unitId, parentId: national.id, code: "R-DHK", name: "Dhaka Region" });
  const territory = await createNode(adminActor, { businessUnitId: unitId, parentId: region.id, code: "T-SAV", name: "Savar" });
  return { national: national.id, region: region.id, territory: territory.id };
}

async function workbook(rows: (string | number)[][]) {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Sheet1");
  for (const row of rows) sheet.addRow(row);
  return new Uint8Array(await book.xlsx.writeBuffer());
}

describe("sales setup per office", () => {
  it("opens on the office with the setup, shows only the picked office's bases, and keeps layers shared", async () => {
    await chain(); // no office given: the unit's only office
    const branch = (await createOffice(adminActor, unitId, { ...officeInput, name: "Chattogram Branch" })).id;

    const first = await getTree(adminActor, unitId);
    expect(first.officeId).toBe(officeId); // the office with the bases opens first
    expect(first.offices.map((o) => o.name).sort()).toEqual(["Chattogram Branch", officeInput.name].sort());
    expect(first.nodes.map((n) => n.code)).toEqual(["BD", "R-DHK", "T-SAV"]);

    const empty = await getTree(adminActor, unitId, branch);
    expect(empty).toMatchObject({ officeId: branch, nodes: [] });
    expect(empty.layers.map((l) => l.name)).toEqual(first.layers.map((l) => l.name)); // layers are the unit's
    expect(empty.layers[0].nodeCount).toBe(0);

    const ctg = await createNode(adminActor, { businessUnitId: unitId, officeId: branch, parentId: "", code: "BD-CTG", name: "Bangladesh" });
    expect((await getTree(adminActor, unitId, branch)).nodes.map((n) => n.code)).toEqual(["BD-CTG"]);
    expect((await getTree(adminActor, unitId, officeId)).nodes.map((n) => n.code)).toEqual(["BD", "R-DHK", "T-SAV"]);
    // A child takes its parent's office, and cannot hang under another office's entry.
    const child = await createNode(adminActor, { businessUnitId: unitId, parentId: ctg.id, code: "R-CTG", name: "Chattogram" });
    expect((await testPrisma().salesTerritoryNode.findUniqueOrThrow({ where: { id: child.id } })).officeId).toBe(branch);
    await expect(createNode(adminActor, { businessUnitId: unitId, officeId, parentId: ctg.id, code: "R-X", name: "X" })).rejects.toThrow(/this office/);
    // An office of another business unit is refused.
    const otherUnit = (await createBusinessUnit(adminActor, { ...businessUnitInput, name: "Other Unit" })).id;
    const foreign = (await createOffice(adminActor, otherUnit, { ...officeInput, name: "Elsewhere" })).id;
    await expect(createNode(adminActor, { businessUnitId: unitId, officeId: foreign, parentId: "", code: "F", name: "F" })).rejects.toThrow(/office of this business unit/);

    // Excel upload of a names-only outline goes into the picked office.
    const result = await importTree(adminActor, unitId, await workbook([["National", "Division"], ["Bangladesh", "Sylhet"]]), branch);
    expect(result.errors).toEqual([]);
    expect((await getTree(adminActor, unitId, branch)).nodes.map((n) => n.name).sort()).toEqual(["Bangladesh", "Chattogram", "Sylhet"]);
    expect((await getTree(adminActor, unitId, officeId)).nodes).toHaveLength(3);
  });
});

describe("sales territory", () => {
  it("seeds the default layers and builds a tree one level at a time", async () => {
    const empty = await getTree(adminActor);
    expect(empty.layers.map((l) => l.name)).toEqual(["National", "Division", "Base", "Base Point", "Route", "Market"]);
    const ids = await chain();
    const tree = await getTree(adminActor, unitId);
    expect(tree.nodes.map((n) => [n.code, n.level])).toEqual(expect.arrayContaining([["BD", 1], ["R-DHK", 2], ["T-SAV", 3]]));
    // Codes are unique per business unit.
    await expect(createNode(adminActor, { businessUnitId: unitId, parentId: ids.national, code: "R-DHK", name: "Other" })).rejects.toBeInstanceOf(AppError);
    // Outsiders cannot touch the tree.
    await expect(createNode(scopedActor([]), { businessUnitId: unitId, parentId: "", code: "X", name: "X" })).rejects.toBeInstanceOf(AppError);
  });

  it("links the Territory layer to a Sales territory and keeps names in sync", async () => {
    const ids = await chain();
    const node = await testPrisma().salesTerritoryNode.findUniqueOrThrow({ where: { id: ids.territory }, include: { salesArea: true } });
    expect(node.salesArea).toMatchObject({ name: "Savar", kind: "TERRITORY" });
    await updateNode(adminActor, ids.territory, { code: "T-SAV", name: "Savar North" });
    expect((await testPrisma().salesArea.findUniqueOrThrow({ where: { id: node.salesAreaId! } })).name).toBe("Savar North");
  });

  it("refuses to delete entries with children or customers", async () => {
    const ids = await chain();
    await expect(deleteNode(adminActor, ids.region)).rejects.toBeInstanceOf(AppError);
    const { salesAreaId } = await testPrisma().salesTerritoryNode.findUniqueOrThrow({ where: { id: ids.territory } });
    const customer = await testPrisma().customer.create({ data: { businessUnitId: unitId, code: "C-1", name: "Lovely Store", territoryId: salesAreaId } });
    await expect(deleteNode(adminActor, ids.territory)).rejects.toBeInstanceOf(AppError);
    await testPrisma().customer.delete({ where: { id: customer.id } });
    await deleteNode(adminActor, ids.territory);
    await deleteNode(adminActor, ids.region);
    expect((await getTree(adminActor, unitId)).nodes).toHaveLength(1);
  });

  it("adds, renames and removes only the deepest empty layer", async () => {
    const { layers } = await getTree(adminActor, unitId);
    const extra = await addLayer(adminActor, unitId, { code: "OUT", name: "Outlet" });
    expect(extra).toBeTruthy();
    const after = await getTree(adminActor, unitId);
    const outlet = after.layers.at(-1)!;
    expect(outlet).toMatchObject({ level: 7, name: "Outlet" });
    await updateLayer(adminActor, outlet.id, { code: "OUT", name: "Shop" });
    // Not the deepest, or the Territory layer → refused.
    await expect(deleteLayer(adminActor, layers[1].id)).rejects.toBeInstanceOf(AppError);
    await expect(deleteLayer(adminActor, layers.find((l) => l.isTerritory)!.id)).rejects.toBeInstanceOf(AppError);
    await deleteLayer(adminActor, outlet.id);
    expect((await getTree(adminActor, unitId)).layers).toHaveLength(6);
  });

  it("assigns employees once per entry", async () => {
    const ids = await chain();
    const employee = await testPrisma().employee.create({ data: { officeId, employeeCode: "E-1", name: "Rahim", joiningDate: new Date("2024-01-01") } });
    const rows = await assignEmployees(adminActor, ids.territory, { employees: [{ employeeId: employee.id, distributionChannel: "General Trade" }] });
    expect(rows).toEqual([expect.objectContaining({ name: "Rahim", distributionChannel: "General Trade" })]);
    await expect(assignEmployees(adminActor, ids.territory, { employees: [{ employeeId: employee.id }] })).rejects.toBeInstanceOf(AppError);
    // All or none: a new employee is not saved along with one already assigned.
    const other = await testPrisma().employee.create({ data: { officeId, employeeCode: "E-2", name: "Karim", joiningDate: new Date("2024-01-01") } });
    await expect(assignEmployees(adminActor, ids.territory, { employees: [{ employeeId: other.id }, { employeeId: employee.id }] })).rejects.toBeInstanceOf(AppError);
    expect(await testPrisma().salesTerritoryEmployee.count()).toBe(1);
    // The login phone stands in for an empty mobile; the employee's own mobile wins.
    const user = await testPrisma().user.create({ data: { name: "Rahim", phone: "01700000001", passwordHash: "x" } });
    await testPrisma().employee.update({ where: { id: employee.id }, data: { userId: user.id, email: "rahim@example.com" } });
    expect(await listAssignments(adminActor, ids.territory)).toEqual([expect.objectContaining({ phone: "01700000001", email: "rahim@example.com" })]);
    await testPrisma().employee.update({ where: { id: employee.id }, data: { mobile: "01800000002" } });
    const options = await employeeOptions(adminActor, ids.territory);
    expect(options.employees.map((e) => e.phone)).toEqual([null, "01800000002"]);
    expect(options.employees.map((e) => e.name)).toEqual(["Karim", "Rahim"]);
    expect(options.channels).toEqual(["General Trade"]);
    expect((await employeeOptions(adminActor, ids.territory, true)).employees).toEqual([]);
    expect(await updateAssignment(adminActor, ids.territory, rows[0].id, { distributionChannel: "SKU-1" })).toEqual([expect.objectContaining({ distributionChannel: "SKU-1" })]);
    expect(await removeAssignment(adminActor, ids.territory, rows[0].id)).toEqual([]);
    await expect(updateAssignment(adminActor, ids.territory, rows[0].id, { distributionChannel: "" })).rejects.toBeInstanceOf(AppError);
  });

  it("makes a code from the layer code when none is given, and keeps it on an empty update", async () => {
    const ids = await chain();
    const first = await createNode(adminActor, { businessUnitId: unitId, parentId: ids.national, name: "Khulna Region" });
    const second = await createNode(adminActor, { businessUnitId: unitId, parentId: ids.national, code: "", name: "Rajshahi Region" });
    // "R-DHK" already sits on the Division layer, so numbering starts at 2.
    expect([first.code, second.code]).toEqual(["DIV-002", "DIV-003"]);
    expect(await updateNode(adminActor, first.id, { code: "", name: "Khulna" })).toMatchObject({ code: "DIV-002", name: "Khulna" });
  });

  it("lists territory-wise customers including everything below, page by page", async () => {
    const ids = await chain();
    const { salesAreaId } = await testPrisma().salesTerritoryNode.findUniqueOrThrow({ where: { id: ids.territory } });
    for (let i = 1; i <= 3; i++) await testPrisma().customer.create({ data: { businessUnitId: unitId, code: `C-${i}`, name: `Store ${i}`, territoryId: salesAreaId, creditLimit: "5000" } });
    const first = await territoryCustomers(adminActor, { businessUnitId: unitId, nodeId: ids.region, customerId: "", search: "", page: 1, pageSize: 2 });
    expect(first.territory).toMatchObject({ name: "Dhaka Region", path: ["Bangladesh", "Dhaka Region"] });
    expect(first.total).toBe(3);
    expect(first.rows).toHaveLength(2);
    expect(first.customers).toHaveLength(3);
    const searched = await territoryCustomers(adminActor, { businessUnitId: unitId, nodeId: ids.territory, customerId: "", search: "store 3", page: 1, pageSize: 30 });
    expect(searched.rows.map((r) => r.code)).toEqual(["C-3"]);
  });

  it("groups customers by territory with a credit limit total", async () => {
    const ids = await chain();
    const other = await createNode(adminActor, { businessUnitId: unitId, parentId: ids.region, code: "T-GZP", name: "Gazipur" });
    const area = async (nodeId: string) => (await testPrisma().salesTerritoryNode.findUniqueOrThrow({ where: { id: nodeId } })).salesAreaId;
    const savar = await area(ids.territory);
    for (const [code, territoryId, creditLimit] of [
      ["C-1", savar, "5000"],
      ["C-2", savar, "2500.50"],
      ["C-3", await area(other.id), null],
    ] as const) {
      await testPrisma().customer.create({ data: { businessUnitId: unitId, code, name: `Store ${code}`, territoryId, creditLimit } });
    }
    // Empty territories are left out; a Sales territory not in the tree yet still lists its customers.
    await createNode(adminActor, { businessUnitId: unitId, parentId: ids.region, code: "T-EMP", name: "Empty" });
    const outside = await testPrisma().salesArea.create({ data: { businessUnitId: unitId, kind: "TERRITORY", name: "Fatullah" } });
    await testPrisma().customer.create({ data: { businessUnitId: unitId, code: "C-4", name: "Store C-4", territoryId: outside.id } });

    const all = await territoryCustomerGroups(adminActor, { businessUnitId: unitId });
    expect(all.groups.map((group) => [group.name, group.code, group.rows.map((row) => row.code), group.creditTotal])).toEqual([
      ["Fatullah", "", ["C-4"], 0],
      ["Gazipur", "T-GZP", ["C-3"], 0],
      ["Savar", "T-SAV", ["C-1", "C-2"], 7500.5],
    ]);
    expect(all).toMatchObject({ total: 4, truncated: false });
    expect(all.customers).toHaveLength(4);
    expect(all.territories.map((territory) => territory.name)).toEqual(["Empty", "Fatullah", "Gazipur", "Savar"]);

    const one = await territoryCustomerGroups(adminActor, { businessUnitId: unitId, territoryId: outside.id });
    expect(one.groups.map((group) => group.name)).toEqual(["Fatullah"]);
    expect((await territoryCustomerGroups(adminActor, { businessUnitId: unitId, nodeId: ids.territory })).groups.map((group) => group.name)).toEqual(["Savar"]);
    expect((await territoryCustomerGroups(adminActor, { businessUnitId: unitId, nodeId: ids.region })).groups).toHaveLength(2);
    expect((await territoryCustomerGroups(adminActor, { businessUnitId: unitId, search: "c-2" })).groups.map((group) => group.rows.length)).toEqual([1]);
    await expect(territoryCustomerGroups(scopedActor([]), { businessUnitId: unitId })).rejects.toBeInstanceOf(AppError);
  });

  it("imports the tree and customer assignments from Excel and exports them back", async () => {
    await getTree(adminActor, unitId);
    const tree = await importTree(
      adminActor,
      unitId,
      await workbook([
        ["National Code", "National Name", "Division Code", "Division Name", "Base Code", "Base Name"],
        ["BD", "Bangladesh", "R-CTG", "Chattogram Region", "T-PAT", "Patiya"],
        ["BD", "Bangladesh", "R-CTG", "Chattogram Region", "T-BOA", "Boalkhali"],
      ]),
    );
    expect(tree.errors).toEqual([]);
    expect(tree.created).toBeGreaterThanOrEqual(4);
    await testPrisma().customer.create({ data: { businessUnitId: unitId, code: "C-9", name: "Hill Store" } });
    const customers = await importCustomers(adminActor, unitId, await workbook([["Customer Code", "Territory Code"], ["C-9", "T-PAT"], ["C-404", "T-PAT"]]));
    expect(customers.errors).toHaveLength(1);
    const patiya = await testPrisma().salesTerritoryNode.findFirstOrThrow({ where: { code: "T-PAT" } });
    expect((await testPrisma().customer.findFirstOrThrow({ where: { code: "C-9" } })).territoryId).toBe(patiya.salesAreaId);

    const book = new ExcelJS.Workbook();
    await book.xlsx.load((await exportTree(adminActor, unitId)) as unknown as ArrayBuffer);
    expect(book.worksheets[0].rowCount).toBe(3);
  });

  it("imports a names-only outline where blank cells repeat the row above", async () => {
    await chain(); // Bangladesh → Dhaka Region → Savar already exist
    const sheet = [
      ["National", "Division", "Territory", "Base Point", "Route", "Market"],
      ["Bangladesh", "Dhaka Region", "Savar", "Badda", "Dokkhin Badda"],
      ["", "", "", "", "", "Dhokhin badda"],
      ["", "", "", "", "", "Brack University"],
      ["", "", "", "", "Moddho Badda"],
      ["", "", "", "", "", "Brack University"], // same name, different route → its own market
      ["", "", "", "", "", "brack university"], // exact repeat → reused, not duplicated
      ["", "Mymensingh", "Mymensingh Territory", "Trishal"],
      ["", "", "", "", "", "Gap row"], // nothing to take the Route from
      ["", "", "Savar"], // a Territory name already used under Dhaka Region
    ];
    const result = await importTree(adminActor, unitId, await workbook(sheet));
    expect(result.created).toBe(9);
    expect(result.errors.map((error) => error.row)).toEqual([9, 10]);

    const tree = await getTree(adminActor, unitId);
    const markets = tree.nodes.filter((node) => node.level === 6);
    expect(markets.map((node) => node.name).sort()).toEqual(["Brack University", "Brack University", "Dhokhin badda"]);
    expect(markets.every((node) => /^MKT-\d{4}$/.test(node.code))).toBe(true);
    const mymensingh = await testPrisma().salesTerritoryNode.findFirstOrThrow({ where: { name: "Mymensingh Territory" }, include: { salesArea: true } });
    expect(mymensingh.salesArea).toMatchObject({ name: "Mymensingh Territory", kind: "TERRITORY" });

    // Uploading the same file again adds nothing.
    expect((await importTree(adminActor, unitId, await workbook(sheet))).created).toBe(0);
  });

  it("cascades Sales Setup table header filters from National → Division → Territory → Base Point", async () => {
    const { national, region: divisionId, territory: territoryId } = await chain();
    const otherDiv = await createNode(adminActor, { businessUnitId: unitId, parentId: national, name: "Chattogram" });
    const otherTer = await createNode(adminActor, { businessUnitId: unitId, parentId: otherDiv.id, name: "Cox's Bazar" });
    const secondTer = await createNode(adminActor, { businessUnitId: unitId, parentId: divisionId, name: "Gazipur" });
    const base = await createNode(adminActor, { businessUnitId: unitId, parentId: territoryId, name: "Badda" });
    const secondBase = await createNode(adminActor, { businessUnitId: unitId, parentId: territoryId, name: "Ashulia" });
    const fullTree = await getTree(adminActor, unitId);

    // Before picking National, only level 1 has options.
    expect(optionsForLayer(fullTree.nodes, 1, {}).map((n) => n.name)).toEqual(["Bangladesh"]);
    expect(optionsForLayer(fullTree.nodes, 2, {})).toEqual([]);
    expect(filterByLayerSelection(fullTree.nodes, {})).toBeNull();

    // Pick National → Division lists only its divisions.
    const s1 = selectLayerFilter({}, 1, national);
    expect(optionsForLayer(fullTree.nodes, 2, s1).map((n) => n.name).sort()).toEqual(["Chattogram", "Dhaka Region"]);
    expect(optionsForLayer(fullTree.nodes, 3, s1)).toEqual([]);

    // Pick Division → Territory lists only that division's territories.
    const s2 = selectLayerFilter(s1, 2, divisionId);
    expect(optionsForLayer(fullTree.nodes, 3, s2).map((n) => n.name).sort()).toEqual(["Gazipur", "Savar"]);
    expect(optionsForLayer(fullTree.nodes, 4, s2)).toEqual([]);

    // Pick Territory → Base Point lists only that territory's base points, and table keeps ancestors + descendants.
    const s3 = selectLayerFilter(s2, 3, territoryId);
    expect(optionsForLayer(fullTree.nodes, 4, s3).map((n) => n.name).sort()).toEqual(["Ashulia", "Badda"]);
    const visibleIds = filterByLayerSelection(fullTree.nodes, s3)!;
    expect(visibleIds.has(national)).toBe(true);
    expect(visibleIds.has(divisionId)).toBe(true);
    expect(visibleIds.has(territoryId)).toBe(true);
    expect(visibleIds.has(base.id)).toBe(true);
    expect(visibleIds.has(secondBase.id)).toBe(true);
    expect(visibleIds.has(secondTer.id)).toBe(false);
    expect(visibleIds.has(otherDiv.id)).toBe(false);
    expect(visibleIds.has(otherTer.id)).toBe(false);

    // Changing a higher level clears deeper picks automatically; deleting a selected node sanitizes cleanly.
    const resetToOtherDiv = selectLayerFilter(s3, 2, otherDiv.id);
    expect(resetToOtherDiv).toEqual({ 1: national, 2: otherDiv.id });
    expect(sanitizeLayerFilter(fullTree.nodes.filter((n) => n.id !== divisionId), s3)).toEqual({ 1: national });
  });
});
