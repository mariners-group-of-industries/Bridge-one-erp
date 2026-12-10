import { myFieldDay, recordMyFieldVisit, type FieldPhoto } from "@/features/rtm/server/field-day.service";
import { badRequest } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";

/** My Field Day: today's check-in, visits and check-out of the signed-in employee. */
export const GET = apiHandler("employees:read", async (_request, _context, actor) => ok(await myFieldDay(actor)));

/**
 * Records the employee's own Check In / Outlet Visit / Check Out at the phone's position.
 * JSON, or multipart with the same fields plus `photo` (the selfie SR Attendance Config may ask for).
 */
export const POST = apiHandler("employees:read", async (request, _context, actor) => {
  if (request.headers.get("content-type")?.includes("multipart/form-data")) {
    const form = await request.formData().catch(() => null);
    if (!form) throw badRequest("The check-in could not be read. Try again.");
    const fields = Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === "string"));
    const file = form.get("photo");
    let photo: FieldPhoto | undefined;
    if (file instanceof File) {
      if (file.size > 6 * 1024 * 1024) throw badRequest("The selfie is larger than 5 MB. Take it again.");
      photo = { type: file.type, size: file.size, bytes: new Uint8Array(await file.arrayBuffer()) };
    }
    return ok(await recordMyFieldVisit(actor, fields, photo), 201);
  }
  return ok(await recordMyFieldVisit(actor, await request.json().catch(() => ({}))), 201);
});
