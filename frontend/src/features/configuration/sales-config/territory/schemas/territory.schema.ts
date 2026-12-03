import { z } from "zod";

// Sales Setup (Configuration › Sales Config): the sales territory tree.

/** Default layers created for a business unit the first time the page is used. */
export const DEFAULT_LAYERS = [
  { code: "NAT", name: "National" },
  { code: "DIV", name: "Division" },
  { code: "TER", name: "Base", isTerritory: true },
  { code: "BP", name: "Base Point" },
  { code: "RTE", name: "Route" },
  { code: "MKT", name: "Market" },
] as const;

const code = (max: number) =>
  z
    .string()
    .trim()
    .min(1, "Code is required.")
    .max(max, `Code must be ${max} characters or fewer.`)
    .regex(/^[A-Za-z0-9._\-/]+$/, "Use letters, digits, . _ - / only.");
const optionalCode = z
  .string()
  .trim()
  .max(30, "Code must be 30 characters or fewer.")
  .regex(/^[A-Za-z0-9._\-/]*$/, "Use letters, digits, . _ - / only.")
  .optional()
  .default("");
const name = (max: number) => z.string().trim().min(1, "Name is required.").max(max, `Name must be ${max} characters or fewer.`);

export const layerInputSchema = z.object({ code: code(20), name: name(50) });
export const nodeInputSchema = z.object({
  businessUnitId: z.guid("Select a business unit."),
  /** The office whose Sales Setup the node belongs to; left out, the parent's office (or the unit's default office). */
  officeId: z.union([z.guid("Select an office."), z.literal("")]).optional().default(""),
  /** Empty for a top-layer node. */
  parentId: z
    .union([z.guid(), z.literal("")])
    .optional()
    .default(""),
  /** Optional: left empty, a code like "REG-001" is made from the layer code. */
  code: optionalCode,
  name: name(100),
});
/** An empty code keeps the current one. */
export const nodeUpdateSchema = z.object({ code: optionalCode, name: name(100) });
export const assignEmployeeSchema = z.object({
  employeeId: z.guid("Select an employee."),
  distributionChannel: z.string().trim().max(100).optional().default(""),
});
/** "Add Employee": everyone in the list is saved together. */
export const assignEmployeesSchema = z.object({ employees: z.array(assignEmployeeSchema).min(1, "Add at least one employee.").max(200) });
export const assignmentUpdateSchema = z.object({ distributionChannel: z.string().trim().max(100).optional().default("") });

export type LayerInput = z.input<typeof layerInputSchema>;
export type NodeInput = z.input<typeof nodeInputSchema>;
export type NodeUpdate = z.input<typeof nodeUpdateSchema>;
/** Links a sales representative to a node (SR on a Base Point, TSM on a Territory …). */
export const linkSalesRepSchema = z.object({ salesPersonId: z.guid("Select a sales representative.") });
export type LinkSalesRepInput = z.input<typeof linkSalesRepSchema>;

export type AssignEmployeesInput = z.input<typeof assignEmployeesSchema>;
export type AssignmentUpdateInput = z.input<typeof assignmentUpdateSchema>;

export const customerListQuerySchema = z.object({
  businessUnitId: z.guid(),
  nodeId: z.guid(),
  customerId: z
    .union([z.guid(), z.literal("")])
    .optional()
    .default(""),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(10).max(100).default(30),
});

export type TerritoryCustomerQuery = z.output<typeof customerListQuerySchema>;

// ─── DTOs ─────────────────────────────────────────────────────────────────────

export interface LayerDto {
  id: string;
  level: number;
  code: string;
  name: string;
  isTerritory: boolean;
  nodeCount: number;
}

export interface NodeDto {
  id: string;
  layerId: string;
  level: number;
  parentId: string | null;
  code: string;
  name: string;
  employeeCount: number;
  /** Customers of the linked Sales territory (Territory layer only). */
  customerCount: number | null;
}

export interface TerritoryTree {
  businessUnits: { id: string; name: string }[];
  businessUnitId: string;
  /** Offices of the business unit; Sales Setup is kept per office. */
  offices: { id: string; name: string }[];
  officeId: string;
  layers: LayerDto[];
  nodes: NodeDto[];
}

export interface SalesRepDto {
  id: string;
  code: string;
  name: string;
  designation: string | null;
  phone: string | null;
  /** The node the rep is linked to now (another node, for the add list). */
  nodeName: string | null;
}

/** Sales representatives of a node and the unit's other active reps to add. */
export interface NodeSalesReps {
  linked: SalesRepDto[];
  options: SalesRepDto[];
}

export interface AssignmentDto {
  id: string;
  employeeId: string;
  name: string;
  designation: string | null;
  phone: string | null;
  email: string | null;
  distributionChannel: string | null;
}

export interface EmployeeOption {
  id: string;
  code: string;
  name: string;
  designation: string | null;
  phone: string | null;
  email: string | null;
}

export interface EmployeeOptions {
  employees: EmployeeOption[];
  /** Distribution channel names to suggest (RTM channels and those already used). */
  channels: string[];
}

export interface TerritoryCustomerRow {
  id: string;
  code: string;
  name: string;
  address: string | null;
  groupName: string | null;
  creditLimit: string | null;
}

export interface TerritoryCustomerList {
  territory: {
    id: string;
    code: string;
    name: string;
    path: string[];
    employees: { name: string; designation: string | null }[];
  };
  customers: { id: string; code: string; name: string }[];
  rows: TerritoryCustomerRow[];
  total: number;
  page: number;
  pageSize: number;
}

export interface TerritoryImportResult {
  created: number;
  updated: number;
  errors: { row: number; message: string }[];
}

/** Territory Wise Customer List: every territory (or those under `nodeId`), each with its customers. */
export const customerGroupQuerySchema = z.object({
  businessUnitId: z.guid(),
  /** One Sales territory (the territory customers are linked to). */
  territoryId: z
    .union([z.guid(), z.literal("")])
    .optional()
    .default(""),
  /** A tree entry: the Sales territories linked below it. */
  nodeId: z
    .union([z.guid(), z.literal("")])
    .optional()
    .default(""),
  customerId: z
    .union([z.guid(), z.literal("")])
    .optional()
    .default(""),
  search: z.string().trim().max(100).optional(),
});
export type TerritoryCustomerGroupQuery = z.input<typeof customerGroupQuerySchema>;

export interface TerritoryCustomerGroup {
  /** The Sales territory. */
  id: string;
  /** Code of its Sales Setup tree entry ("" when it is not in the tree). */
  code: string;
  name: string;
  rows: TerritoryCustomerRow[];
  creditTotal: number;
}

export interface TerritoryCustomerGroups {
  /** Every Sales territory of the business unit (for the Territory filter). */
  territories: { id: string; name: string }[];
  groups: TerritoryCustomerGroup[];
  /** Customers of the territories shown (for the Customer filter). */
  customers: { id: string; code: string; name: string }[];
  total: number;
  /** More customers matched than are listed. */
  truncated: boolean;
}
