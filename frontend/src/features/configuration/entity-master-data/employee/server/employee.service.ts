import { assertAttendanceIdFree, nextAttendanceId, queueEmployeeOnDevices } from "@/features/configuration/gateways/attendance-device/server/device-users.service";
import type { Prisma } from "@/generated/prisma/client";
import { actorUserId, canSeeOffice, type Actor } from "@/lib/auth/actor";
import { conflict, notFound } from "@/lib/api/errors";
import { db } from "@/lib/prisma/client";
import { employeeScope } from "@/features/hrm/shared/hr-access";
import type {
  CreateEmployeeInput,
  CreateEmployeeResult,
  EmployeeFilterOptions,
  EmployeeFormOptions,
  EmployeeList,
  EmployeeListQuery,
  EmployeeListRow,
} from "../schemas/employee.schema";
import { EMPLOYEE_NO_LOGIN, USER_ROLE_LABELS } from "../schemas/employee.schema";

/** Companies, the top bar's business unit, and the offices in the user's User Permission. */
function scopeWhere(actor: Actor): Prisma.EmployeeWhereInput {
  return employeeScope(actor);
}

const escapeLike = (value: string) => value.replace(/[\\%_]/g, (char) => `\\${char}`);

function searchWhere(search: string): Prisma.EmployeeWhereInput {
  const contains = { contains: escapeLike(search), mode: "insensitive" as const };
  return {
    OR: [
      { employeeCode: contains },
      { attendanceId: contains },
      { name: contains },
      // "Mobile" is the employee's own numbers, and the phone of their ERP login.
      { mobile: contains },
      { officialContact: contains },
      { user: { is: { phone: contains } } },
    ],
  };
}

const dateOnly = (value: Date) => value.toISOString().slice(0, 10);

const rowSelect = {
  id: true,
  employeeCode: true,
  attendanceId: true,
  name: true,
  designation: true,
  department: true,
  employeeType: true,
  joiningDate: true,
  terminationDate: true,
  isActive: true,
  updatedAt: true,
  office: { select: { name: true, businessUnit: { select: { dateFormat: true } } } },
  user: { select: { phone: true, role: true, dynamicRole: { select: { name: true } } } },
  updatedBy: { select: { name: true } },
} satisfies Prisma.EmployeeSelect;

type RowRecord = Prisma.EmployeeGetPayload<{ select: typeof rowSelect }>;

function toRow(record: RowRecord): EmployeeListRow {
  return {
    id: record.id,
    employeeCode: record.employeeCode,
    attendanceId: record.attendanceId,
    name: record.name,
    designation: record.designation,
    department: record.department,
    officeName: record.office.name,
    joiningDate: dateOnly(record.joiningDate),
    terminationDate: record.terminationDate ? dateOnly(record.terminationDate) : null,
    mobile: record.user?.phone ?? null,
    employeeType: record.employeeType,
    // The role picked in ERP Login › User Role; the built-in system role only when none was picked.
    userRole: record.user ? (record.user.dynamicRole?.name ?? USER_ROLE_LABELS[record.user.role]) : null,
    lastActionBy: record.updatedBy?.name ?? null,
    lastActionAt: record.updatedAt.toISOString(),
    isActive: record.isActive,
    dateFormat: record.office.businessUnit.dateFormat,
  };
}

/** Sort key → Prisma order; Office and User Role sort by the related name/role, blanks last. */
function sortOrder(sort: EmployeeListQuery["sort"], order: EmployeeListQuery["order"]): Prisma.EmployeeOrderByWithRelationInput {
  switch (sort) {
    case "office":
      return { office: { name: order } };
    case "userRole":
      return { user: { dynamicRole: { name: order } } };
    case "attendanceId":
    case "designation":
    case "department":
    case "mobile":
    case "employeeType":
      return { [sort]: { sort: order, nulls: "last" } };
    default:
      return { [sort]: order };
  }
}

/** Number-aware text order: "999" before "1000", "EMP-2" before "EMP-10". */
const NATURAL = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/**
 * One page sorted by Employee Id or Attendance Id in number order. IDs are text and of
 * mixed length, so the database's text order would put "100120658" before "50001".
 * Sorts the matching ids in memory (employee counts are small), then loads the page.
 */
async function naturalPage(
  where: Prisma.EmployeeWhereInput,
  field: "employeeCode" | "attendanceId",
  order: EmployeeListQuery["order"],
  page: number,
  pageSize: number,
) {
  const keys = await db().employee.findMany({ where, select: { id: true, employeeCode: true, attendanceId: true } });
  const sign = order === "desc" ? -1 : 1;
  keys.sort((a, b) => {
    const x = a[field];
    const y = b[field];
    // Blank Attendance Ids go last in either direction.
    if (!x || !y) return x === y ? a.id.localeCompare(b.id) : x ? -1 : 1;
    return sign * NATURAL.compare(x, y) || a.id.localeCompare(b.id);
  });
  const ids = keys.slice((page - 1) * pageSize, page * pageSize).map((key) => key.id);
  const rows = await db().employee.findMany({ where: { id: { in: ids } }, select: rowSelect });
  const position = new Map(ids.map((id, index) => [id, index]));
  return rows.sort((a, b) => position.get(a.id)! - position.get(b.id)!);
}

export async function listEmployees(actor: Actor, query: EmployeeListQuery): Promise<EmployeeList> {
  const where: Prisma.EmployeeWhereInput = {
    AND: [
      scopeWhere(actor),
      query.search ? searchWhere(query.search) : {},
      query.status ? { isActive: query.status === "active" } : {},
      query.userType ? { employeeType: query.userType } : {},
      query.officeId ? { officeId: query.officeId } : {},
      query.department ? { department: query.department } : {},
      query.designation ? { designation: query.designation } : {},
      query.login ? { user: query.login === "yes" ? { isNot: null } : { is: null } } : {},
      query.userRole ? { user: query.userRole === EMPLOYEE_NO_LOGIN ? { is: null } : { is: { roleId: query.userRole } } } : {},
      query.joinedFrom ? { joiningDate: { gte: new Date(`${query.joinedFrom}T00:00:00.000Z`) } } : {},
      query.joinedTo ? { joiningDate: { lte: new Date(`${query.joinedTo}T00:00:00.000Z`) } } : {},
    ],
  };

  const totalRecords = await db().employee.count({ where });
  const totalPages = Math.ceil(totalRecords / query.pageSize);
  const page = Math.min(query.page, Math.max(totalPages, 1));

  const records =
    totalRecords === 0
      ? []
      : query.sort === "employeeCode" || query.sort === "attendanceId"
        ? await naturalPage(where, query.sort, query.order, page, query.pageSize)
        : await db().employee.findMany({
            where,
            select: rowSelect,
            orderBy: [sortOrder(query.sort, query.order), { id: "asc" }],
            skip: (page - 1) * query.pageSize,
            take: query.pageSize,
          });

  return {
    rows: records.map(toRow),
    pagination: { page, pageSize: query.pageSize, totalRecords, totalPages },
  };
}

export async function employeeFilterOptions(actor: Actor): Promise<EmployeeFilterOptions> {
  const scope = scopeWhere(actor);
  const [types, departments, designations, offices, roles] = await Promise.all([
    db().employee.findMany({ where: { AND: [scope, { employeeType: { not: null } }] }, distinct: ["employeeType"], select: { employeeType: true }, orderBy: { employeeType: "asc" } }),
    db().employee.findMany({ where: { AND: [scope, { department: { not: null } }] }, distinct: ["department"], select: { department: true }, orderBy: { department: "asc" } }),
    db().employee.findMany({ where: { AND: [scope, { designation: { not: null } }] }, distinct: ["designation"], select: { designation: true }, orderBy: { designation: "asc" } }),
    // Only offices that have employees, so every choice returns rows.
    db().office.findMany({
      where: { employees: { some: scope }, ...(actor.companyScope === "ALL" ? {} : { businessUnit: { companyId: { in: [...actor.companyScope] } } }) },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    db().role.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  const values = (rows: Record<string, string | null>[], key: string) => rows.flatMap((row) => (row[key] ? [row[key]!] : []));
  return {
    employeeTypes: values(types, "employeeType"),
    departments: values(departments, "department"),
    designations: values(designations, "designation"),
    offices: offices.map((o) => ({ value: o.id, label: o.name })),
    roles: roles.map((r) => ({ value: r.id, label: r.name })),
  };
}

/** Employee types offered before any employee has one. */
const EMPLOYEE_TYPE_DEFAULTS = ["Full Time", "Part Time", "Contractual", "Probation", "Intern"];

/** "Name (Code)", so two people with the same name can be told apart. */
const employeeLabel = (name: string, code: string) => `${name.trim()} (${code})`;

/** Defaults first, then values already in use that are not among them; no duplicates. */
const merged = (defaults: string[], used: string[]) => [...new Set([...defaults, ...used])];

export async function employeeFormOptions(actor: Actor): Promise<EmployeeFormOptions> {
  const scope = scopeWhere(actor);

  const [offices, designations, hrPositions, departments, departmentSections, employeeTypes, serviceCategories, employeePolicies, supervisors, lineManagers, activeEmployees, productionSections] =
    await Promise.all([
      db().office.findMany({
        where: {
          ...(actor.companyScope === "ALL" ? {} : { businessUnit: { companyId: { in: [...actor.companyScope] } } }),
          ...(actor.officeAccess ? { id: { in: [...actor.officeAccess] } } : {}),
        },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      db().employee.findMany({ where: { AND: [scope, { designation: { not: null } }] }, distinct: ["designation"], select: { designation: true }, orderBy: { designation: "asc" } }),
      db().employee.findMany({ where: { AND: [scope, { hrPosition: { not: null } }] }, distinct: ["hrPosition"], select: { hrPosition: true }, orderBy: { hrPosition: "asc" } }),
      db().employee.findMany({ where: { AND: [scope, { department: { not: null } }] }, distinct: ["department"], select: { department: true }, orderBy: { department: "asc" } }),
      db().employee.findMany({ where: { AND: [scope, { departmentSection: { not: null } }] }, distinct: ["departmentSection"], select: { departmentSection: true }, orderBy: { departmentSection: "asc" } }),
      db().employee.findMany({ where: { AND: [scope, { employeeType: { not: null } }] }, distinct: ["employeeType"], select: { employeeType: true }, orderBy: { employeeType: "asc" } }),
      db().employee.findMany({ where: { AND: [scope, { serviceCategory: { not: null } }] }, distinct: ["serviceCategory"], select: { serviceCategory: true }, orderBy: { serviceCategory: "asc" } }),
      db().employee.findMany({ where: { AND: [scope, { employeePolicy: { not: null } }] }, distinct: ["employeePolicy"], select: { employeePolicy: true }, orderBy: { employeePolicy: "asc" } }),
      db().employee.findMany({ where: { AND: [scope, { supervisor: { not: null } }] }, distinct: ["supervisor"], select: { supervisor: true }, orderBy: { supervisor: "asc" } }),
      db().employee.findMany({ where: { AND: [scope, { lineManager: { not: null } }] }, distinct: ["lineManager"], select: { lineManager: true }, orderBy: { lineManager: "asc" } }),
      // Anyone active can be picked as a supervisor or line manager.
      db().employee.findMany({ where: { AND: [scope, { isActive: true }] }, select: { name: true, employeeCode: true }, orderBy: { name: "asc" } }),
      // Department sections set up in Production (Juice, Snacks …).
      db().productionDepartmentSection.findMany({
        where: actor.companyScope === "ALL" ? {} : { department: { businessUnit: { companyId: { in: [...actor.companyScope] } } } },
        distinct: ["name"],
        select: { name: true },
        orderBy: { name: "asc" },
      }),
    ]);

  const people = activeEmployees.map((e) => employeeLabel(e.name, e.employeeCode));

  return {
    offices,
    designations:       designations.flatMap((r) => (r.designation ? [r.designation] : [])),
    hrPositions:        hrPositions.flatMap((r) => (r.hrPosition ? [r.hrPosition] : [])),
    departments:        departments.flatMap((r) => (r.department ? [r.department] : [])),
    departmentSections: merged(productionSections.map((r) => r.name), departmentSections.flatMap((r) => (r.departmentSection ? [r.departmentSection] : []))),
    employeeTypes:      merged(EMPLOYEE_TYPE_DEFAULTS, employeeTypes.flatMap((r) => (r.employeeType ? [r.employeeType] : []))),
    serviceCategories:  serviceCategories.flatMap((r) => (r.serviceCategory ? [r.serviceCategory] : [])),
    employeePolicies:   employeePolicies.flatMap((r) => (r.employeePolicy ? [r.employeePolicy] : [])),
    supervisors:        merged(people, supervisors.flatMap((r) => (r.supervisor ? [r.supervisor] : []))),
    lineManagers:       merged(people, lineManagers.flatMap((r) => (r.lineManager ? [r.lineManager] : []))),
  };
}

type Tx = Prisma.TransactionClient;

/**
 * The next Employee ID for an office: its highest numeric code + 1 (each office
 * keeps its own series, e.g. 10000…, 20000…, 50000…), skipping any code another
 * employee already has. Null when the office has no numeric codes yet.
 */
async function nextEmployeeCodeIn(tx: Tx | ReturnType<typeof db>, officeId: string): Promise<string | null> {
  const [row] = await tx.$queryRaw<{ max: bigint | null }[]>`
    SELECT MAX(CAST("employeeCode" AS BIGINT)) AS max
    FROM employees
    WHERE "officeId" = ${officeId}::uuid AND "employeeCode" ~ '^[0-9]{1,15}$'`;
  if (row?.max == null) return null;
  let next = row.max + BigInt(1);
  // Step past codes already used in another office.
  while (await tx.employee.findFirst({ where: { employeeCode: String(next) }, select: { id: true } })) next += BigInt(1);
  return String(next);
}

export async function nextEmployeeCode(actor: Actor, officeId: string): Promise<{ employeeCode: string | null }> {
  if (!canSeeOffice(actor, officeId)) throw notFound("Office");
  return { employeeCode: await nextEmployeeCodeIn(db(), officeId) };
}

/**
 * Creates the employee. A blank Attendance ID gets the next free number, and the
 * employee is queued as a user on the attendance devices (ZKTeco push).
 */
export async function createEmployee(actor: Actor, input: CreateEmployeeInput): Promise<CreateEmployeeResult> {
  const toDate = (s?: string) => (s ? new Date(s) : undefined);
  if (!canSeeOffice(actor, input.officeId)) throw notFound("Office");
  return db().$transaction(async (tx) => {
  // One create at a time, so two HR users saving together cannot take the same Employee ID.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('employee-code'))`;
  const codeOwner = await tx.employee.findFirst({ where: { employeeCode: input.employeeCode }, select: { name: true } });
  if (codeOwner) {
    const suggestion = await nextEmployeeCodeIn(tx, input.officeId);
    throw conflict(`Employee ID ${input.employeeCode} already belongs to ${codeOwner.name}.${suggestion ? ` The next free ID for this office is ${suggestion}.` : ""}`);
  }
  const typed = input.attendanceId?.trim();
  if (typed) await assertAttendanceIdFree(tx, typed);
  const attendanceId = typed || (await nextAttendanceId(tx));
  const record = await tx.employee.create({
    data: {
      officeId:           input.officeId,
      employeeCode:       input.employeeCode,
      attendanceId,
      name:               input.name,
      designation:        input.designation || null,
      hrPosition:         input.hrPosition || null,
      department:         input.department || null,
      departmentSection:  input.departmentSection || null,
      employeeType:       input.employeeType || null,
      serviceCategory:    input.serviceCategory || null,
      employeePolicy:     input.employeePolicy || null,
      location:           input.location || null,
      joiningDate:        new Date(input.joiningDate),
      confirmationDate:   toDate(input.confirmationDate),
      terminationDate:    toDate(input.terminationDate),
      mobile:             input.mobile || null,
      email:              input.email || null,
      officialContact:    input.officialContact || null,
      religion:           input.religion || null,
      gender:             input.gender || null,
      bloodGroup:         input.bloodGroup || null,
      dateOfBirth:        toDate(input.dateOfBirth),
      fathersName:        input.fathersName || null,
      mothersName:        input.mothersName || null,
      nidNumber:          input.nidNumber || null,
      presentAddress:     input.presentAddress || null,
      permanentAddress:   input.permanentAddress || null,
      supervisor:         input.supervisor || null,
      lineManager:        input.lineManager || null,
      holdSalary:         input.holdSalary,
      departmentApproval: input.departmentApproval,
      isService:          input.isService,
      holdPayment:        input.holdPayment,
      isReseller:         input.isReseller,
      isUser:             input.isUser,
      updatedById:        actorUserId(actor),
    },
    select: { id: true, employeeCode: true },
  });
  await queueEmployeeOnDevices(record.id, tx);
  return record;
  });
}
