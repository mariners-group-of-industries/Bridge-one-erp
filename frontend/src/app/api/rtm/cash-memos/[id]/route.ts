import { deleteEmployeeCashMemo, updateEmployeeCashMemo } from "@/features/rtm/server/cash-memo.service";
import { removeId, writeId } from "@/features/rtm/server/routes";

export const PATCH = writeId((actor, id, body) => updateEmployeeCashMemo(actor, id, body));

export const DELETE = removeId((actor, id) => deleteEmployeeCashMemo(actor, id));
