import { z } from "zod";

export const DEFAULT_ATTENDANCE_MESSAGE_TEMPLATE = [
  "Assalamualaikum Sir,",
  "Name: {employee_name} (ID: {employee_id})",
  "Desig: {designation}",
  "Dept: {department} | Office: {office}",
  "Shift: {shift}",
  "In-Time: {date} at {time} ({status} as per software report)",
].join("\n");

export const DEFAULT_CHECK_IN_TEMPLATE = [
  "Assalamualaikum Sir,",
  "Name: {employee_name} (ID: {employee_id})",
  "Desig: {designation}",
  "Dept: {department} | Office: {office}",
  "Shift: {shift}",
  "In-Time: {date} at {time} ({status} as per software report)",
].join("\n");

export const DEFAULT_LATE_TEMPLATE = [
  "Assalamualaikum Sir,",
  "Name: {employee_name} (ID: {employee_id})",
  "Desig: {designation}",
  "Dept: {department} | Office: {office}",
  "Shift: {shift}",
  "In-Time: {date} at {time} (Late by {late_duration} as per software report)",
].join("\n");

export const DEFAULT_CHECK_OUT_TEMPLATE = [
  "Assalamualaikum Sir,",
  "Name: {employee_name} (ID: {employee_id})",
  "Desig: {designation}",
  "Dept: {department} | Office: {office}",
  "Shift: {shift}",
  "Out-Time: {date} at {time} (Checked Out)",
].join("\n");

export const notificationRouteSchema = z.object({
  id: z.string().uuid().optional(),
  officeId: z.string().uuid().optional().nullable(),
  department: z.string().trim().max(120).optional().nullable(),
  whatsappGroupId: z
    .string()
    .trim()
    .min(5, "WhatsApp Group ID is required")
    .max(120)
    .refine((v) => v.endsWith("@g.us"), "WhatsApp Group ID must end with @g.us"),
  whatsappGroupName: z.string().trim().max(200).optional().nullable(),
  isActive: z.boolean().default(true),
});

export type NotificationRouteInput = z.infer<typeof notificationRouteSchema>;

export const notificationSettingSchema = z.object({
  enabled: z.boolean(),
  notifyCheckIn: z.boolean(),
  notifyLate: z.boolean(),
  notifyCheckOut: z.boolean(),
  whatsappGroupId: z
    .string()
    .trim()
    .max(120)
    .refine((v) => !v || v.endsWith("@g.us"), "WhatsApp Group ID must end with @g.us")
    .optional()
    .nullable(),
  whatsappGroupName: z.string().trim().max(200).optional().nullable(),
  departmentFilter: z.string().trim().max(500).optional().nullable(),
  messageTemplate: z.string().trim().min(5, "Message template is required").max(1500),
  checkInTemplate: z.string().trim().min(5).max(1500).optional().nullable(),
  lateTemplate: z.string().trim().min(5).max(1500).optional().nullable(),
  checkOutTemplate: z.string().trim().min(5).max(1500).optional().nullable(),
  maxRetryAttempts: z.coerce.number().int().min(1).max(15).optional(),
  maxNotificationAgeMinutes: z.coerce.number().int().min(15).max(1440).optional(),
  routes: z.array(notificationRouteSchema).max(100).optional(),
});

export type NotificationSettingInput = z.infer<typeof notificationSettingSchema>;

export const testNotificationSchema = z.object({
  groupId: z
    .string()
    .trim()
    .refine((v) => !v || v.endsWith("@g.us"), "WhatsApp Group ID must end with @g.us")
    .optional()
    .nullable(),
  eventType: z.enum(["CHECK_IN", "LATE", "CHECK_OUT"]).optional(),
  message: z.string().trim().min(1).max(1500).optional(),
});

export const gatewayActionSchema = z.object({
  action: z.enum(["connect", "reconnect", "generate_qr", "disconnect", "logout"]),
});

export const retryOutboxSchema = z.object({
  force: z.boolean().optional(),
});

export const outboxFilterSchema = z.object({
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  officeId: z.string().uuid().optional(),
  department: z.string().trim().max(120).optional(),
  status: z.enum(["PENDING", "PROCESSING", "SENT", "DELIVERED", "FAILED", "EXPIRED", "SKIPPED"]).optional(),
  eventType: z.enum(["CHECK_IN", "CHECK_OUT"]).optional(),
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(10).max(100).default(25),
});

export type OutboxFilterInput = z.infer<typeof outboxFilterSchema>;
