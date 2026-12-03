import { apiRequest } from "@/lib/api/client";
import type { AssignEmployeesInput, AssignmentDto, AssignmentUpdateInput, EmployeeOptions, LayerInput, LinkSalesRepInput, NodeInput, NodeSalesReps, NodeUpdate, TerritoryCustomerGroups, TerritoryCustomerList, TerritoryImportResult, TerritoryTree } from "../schemas/territory.schema";

const BASE = "/api/configuration/sales-config/territories";
const json = (method: string, body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body),
});
const qs = (params: Record<string, string | number | undefined>) => new URLSearchParams(Object.entries(params).flatMap(([k, v]) => (v === undefined || v === "" ? [] : [[k, String(v)]]))).toString();

export const territoryApi = {
  tree: (businessUnitId?: string, officeId?: string) => apiRequest<TerritoryTree>(`${BASE}?${qs({ businessUnitId, officeId })}`),
  addLayer: (businessUnitId: string, input: LayerInput) => apiRequest<unknown>(`${BASE}/layers`, json("POST", { businessUnitId, ...input })),
  updateLayer: (id: string, input: LayerInput) => apiRequest<unknown>(`${BASE}/layers/${id}`, json("PUT", input)),
  deleteLayer: (id: string) => apiRequest<void>(`${BASE}/layers/${id}`, { method: "DELETE" }),
  addNode: (input: NodeInput) => apiRequest<{ id: string }>(`${BASE}/nodes`, json("POST", input)),
  updateNode: (id: string, input: NodeUpdate) => apiRequest<unknown>(`${BASE}/nodes/${id}`, json("PUT", input)),
  deleteNode: (id: string) => apiRequest<void>(`${BASE}/nodes/${id}`, { method: "DELETE" }),
  assignments: (nodeId: string) => apiRequest<AssignmentDto[]>(`${BASE}/nodes/${nodeId}/employees`),
  employeeOptions: (nodeId: string, otherUnits: boolean) => apiRequest<EmployeeOptions>(`${BASE}/nodes/${nodeId}/employee-options?${qs({ otherUnits: otherUnits ? "true" : undefined })}`),
  assign: (nodeId: string, input: AssignEmployeesInput) => apiRequest<AssignmentDto[]>(`${BASE}/nodes/${nodeId}/employees`, json("POST", input)),
  updateAssignment: (nodeId: string, assignmentId: string, input: AssignmentUpdateInput) =>
    apiRequest<AssignmentDto[]>(`${BASE}/nodes/${nodeId}/employees/${assignmentId}`, json("PUT", input)),
  unassign: (nodeId: string, assignmentId: string) => apiRequest<AssignmentDto[]>(`${BASE}/nodes/${nodeId}/employees/${assignmentId}`, { method: "DELETE" }),
  salesReps: (nodeId: string) => apiRequest<NodeSalesReps>(`${BASE}/nodes/${nodeId}/sales-reps`),
  linkSalesRep: (nodeId: string, input: LinkSalesRepInput) => apiRequest<NodeSalesReps>(`${BASE}/nodes/${nodeId}/sales-reps`, json("POST", input)),
  unlinkSalesRep: (nodeId: string, salesPersonId: string) => apiRequest<NodeSalesReps>(`${BASE}/nodes/${nodeId}/sales-reps/${salesPersonId}`, { method: "DELETE" }),
  customers: (params: { businessUnitId: string; nodeId: string; customerId?: string; search?: string; page: number; pageSize?: number }) =>
    apiRequest<TerritoryCustomerList>(`${BASE}/customers?${qs(params)}`),
  customerGroups: (params: { businessUnitId: string; territoryId?: string; nodeId?: string; customerId?: string; search?: string }) =>
    apiRequest<TerritoryCustomerGroups>(`${BASE}/customer-groups?${qs(params)}`),
  excelUrl: (businessUnitId: string, kind: "tree" | "customers", nodeId?: string, officeId?: string) => `${BASE}/excel?${qs({ businessUnitId, kind, nodeId, officeId })}`,
  templateUrl: (businessUnitId: string, officeId?: string) => `${BASE}/template?${qs({ businessUnitId, officeId })}`,
  upload: (businessUnitId: string, kind: "tree" | "customers", file: File, officeId?: string) => {
    const form = new FormData();
    form.set("file", file);
    form.set("businessUnitId", businessUnitId);
    if (officeId) form.set("officeId", officeId);
    form.set("kind", kind);
    return apiRequest<TerritoryImportResult>(`${BASE}/import`, {
      method: "POST",
      body: form,
    });
  },
};
