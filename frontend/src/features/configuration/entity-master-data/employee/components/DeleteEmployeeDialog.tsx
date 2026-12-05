"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import { ApiClientError, errorMessage } from "@/lib/api/client";
import type { EmployeeActionTarget } from "../actions/employee-actions";
import { employeeApi } from "../services/employee.api";

interface DeleteEmployeeDialogProps {
  employee: EmployeeActionTarget | null;
  onClose: () => void;
  /** The list changed (deleted or marked Inactive). */
  onChanged: () => void;
}

/** Why the employee cannot be deleted (they have payroll, leave … history). */
interface Blocked {
  message: string;
  canDeactivate: boolean;
}

/**
 * Deletes an employee after confirmation. An employee with history cannot be
 * deleted; the dialog then offers to mark them Inactive instead.
 */
export function DeleteEmployeeDialog({ employee, onClose, onChanged }: DeleteEmployeeDialogProps) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState<Blocked | null>(null);

  const close = () => {
    if (busy) return;
    setBlocked(null);
    onClose();
  };

  const run = async (work: () => Promise<unknown>, done: string) => {
    if (!employee) return;
    setBusy(true);
    try {
      await work();
      toast.success(done);
      setBlocked(null);
      onClose();
      onChanged();
    } catch (err) {
      if (err instanceof ApiClientError && err.code === "IN_USE") {
        setBlocked({ message: err.message, canDeactivate: employee.isActive !== false });
      } else {
        toast.error(errorMessage(err));
      }
    } finally {
      setBusy(false);
    }
  };

  const name = employee ? `${employee.name} (${employee.employeeCode})` : "";

  return (
    <Dialog
      open={employee !== null}
      title={blocked ? "Employee cannot be deleted" : "Delete employee?"}
      onClose={close}
      footer={
        <>
          <Button onClick={close} disabled={busy}>
            {blocked && !blocked.canDeactivate ? "Close" : "Cancel"}
          </Button>
          {blocked ? (
            blocked.canDeactivate && (
              <Button variant="accent" loading={busy} onClick={() => run(() => employeeApi.setActive(employee!.employeeId, false), `${employee!.name} marked Inactive.`)}>
                Mark Inactive
              </Button>
            )
          ) : (
            <Button variant="danger" loading={busy} onClick={() => run(() => employeeApi.remove(employee!.employeeId), `${employee!.name} deleted.`)}>
              Delete
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-2 text-sm text-ink-muted">
        {blocked ? (
          <>
            <p>{blocked.message}</p>
            {blocked.canDeactivate && <p>An Inactive employee keeps all their records but can no longer sign in to the ERP.</p>}
          </>
        ) : (
          <>
            <p>
              Delete <strong className="text-ink">{name}</strong>? Their profile, documents and salary setup are removed and their ERP login is switched off. This cannot be undone.
            </p>
            <p>Their attendance punches stay in the ERP as unmatched punches.</p>
          </>
        )}
      </div>
    </Dialog>
  );
}
