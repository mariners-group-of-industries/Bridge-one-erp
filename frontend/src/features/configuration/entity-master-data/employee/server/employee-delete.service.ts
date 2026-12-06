import { inUse, notFound, conflict } from "@/lib/api/errors";
import { actorUserId, type Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";

// Deleting an employee removes them and their own profile data (documents, salary
// setup, academics, employment history, calendar, territory assignments). Records
// that are part of the company's history (payroll, leave, sales, RTM …) are never
// deleted with them: an employee who has any is marked Inactive instead, which keeps
// that history and stops their login.

/** History that blocks a delete: relation name on Employee → label shown to the user. */
const HISTORY = {
  payrollRunLines: "payroll",
  payrollBatchLines: "payroll batches",
  bonusLines: "bonus",
  salaryIncrements: "salary increments",
  leaveApplications: "leave applications",
  movementApplications: "movement applications",
  attendanceAdjustments: "attendance adjustments",
  overtimeEntries: "overtime",
  hrPolicyRecords: "HR policy records",
  workCenterOperators: "production work centres",
  approverOf: "approval setup",
  drivenDeliveries: "sales deliveries",
  advanceCollections: "sales collections",
  rtmOrders: "RTM orders",
  rtmDeliveries: "RTM deliveries",
  rtmCollections: "RTM collections",
  rtmVisits: "RTM visits",
  rtmTourPlans: "RTM tour plans",
} as const;

type HistoryKey = keyof typeof HISTORY;
export type EmployeeHistoryCounts = Partial<Record<HistoryKey, number>>;

/** "payroll (3), leave applications (2)", or "" when nothing blocks the delete. */
export function describeHistory(counts: EmployeeHistoryCounts): string {
  return (Object.keys(HISTORY) as HistoryKey[])
    .filter((key) => (counts[key] ?? 0) > 0)
    .map((key) => `${HISTORY[key]} (${counts[key]})`)
    .join(", ");
}

const historySelect = Object.fromEntries(Object.keys(HISTORY).map((key) => [key, true])) as Record<HistoryKey, true>;

async function findInScope(employeeId: string, actor: Actor) {
  const employee = await db().employee.findUnique({
    where: { id: employeeId },
    select: {
      id: true,
      name: true,
      isActive: true,
      userId: true,
      user: { select: { isMaster: true } },
      office: { select: { businessUnit: { select: { companyId: true } } } },
      _count: { select: historySelect },
    },
  });
  if (!employee) throw notFound("Employee");
  if (actor.companyScope !== "ALL" && !actor.companyScope.includes(employee.office.businessUnit.companyId)) throw notFound("Employee");
  return employee;
}

/** The employee's ERP login (if any) can no longer sign in, and open sessions end. */
function lockLogin(userId: string) {
  return [
    db().user.update({ where: { id: userId }, data: { isActive: false, erpAccess: false, status: "INACTIVE" } }),
    db().userSession.deleteMany({ where: { userId } }),
  ];
}

function assertNotSelfOrMaster(employee: { userId: string | null; user: { isMaster: boolean } | null }, actor: Actor) {
  if (employee.userId && employee.userId === actor.id) throw conflict("You cannot delete or deactivate your own employee record.");
  if (employee.user?.isMaster) throw conflict("This employee is linked to the master account and cannot be deleted or deactivated.");
}

export async function deleteEmployee(employeeId: string, actor: Actor): Promise<void> {
  const employee = await findInScope(employeeId, actor);
  assertNotSelfOrMaster(employee, actor);
  const history = describeHistory(employee._count);
  if (history) {
    throw inUse(
      `${employee.name} has ${history}, so they cannot be deleted without losing that history.` +
        (employee.isActive ? " Mark them Inactive instead." : " They are already Inactive."),
    );
  }
  // Attendance punches stay and become unmatched; documents, salary setup etc. go with the employee.
  await db().$transaction([...(employee.userId ? lockLogin(employee.userId) : []), db().employee.delete({ where: { id: employee.id } })]);
}

export async function setEmployeeActive(employeeId: string, actor: Actor, isActive: boolean): Promise<{ isActive: boolean }> {
  const employee = await findInScope(employeeId, actor);
  if (!isActive) assertNotSelfOrMaster(employee, actor);
  await db().$transaction([
    db().employee.update({ where: { id: employee.id }, data: { isActive, updatedById: actorUserId(actor) } }),
    // Reactivating the employee does not reopen their login; that is done in ERP Access.
    ...(!isActive && employee.userId ? lockLogin(employee.userId) : []),
  ]);
  return { isActive };
}
