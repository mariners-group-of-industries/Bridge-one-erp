import { NextResponse } from "next/server";
import type { Actor } from "@/lib/auth/actor";
import { getConnectPool } from "@/lib/connect/db";
import { bad, canManage, loadMe, postSystemNote, type Params } from "@/lib/connect/groups";
import { broadcastToConversation } from "@/lib/connect/realtime";
import { connectRoute } from "@/lib/connect/route";

/**
 * PATCH { name?, description? } — a group admin renames the group or changes its topic.
 * Members see the change live and as a note in the chat.
 */
async function handlePATCH(req: Request, { params }: Params, actor: Actor) {
  try {
    const { id } = await params;
    const me = await loadMe(id, actor);
    if (me instanceof NextResponse) return me;
    if (me.type !== "GROUP") return bad(400, "Only a group can be renamed.");
    if (!canManage(me, actor)) return bad(403, "Only a group admin can edit the group.");

    const body = await req.json().catch(() => ({}));
    const rawName = typeof body?.name === "string" ? body.name.trim() : undefined;
    const description = typeof body?.description === "string" ? body.description.trim().slice(0, 500) : undefined;
    if (rawName === undefined && description === undefined) return bad(400, "Nothing to change.");
    if (rawName !== undefined && !rawName.replace(/^#/, "")) return bad(400, "The group name cannot be empty.");
    const name = rawName === undefined ? undefined : (rawName.startsWith("#") ? rawName : `#${rawName}`).slice(0, 150);

    const res = await getConnectPool().query(
      `WITH old AS (SELECT name FROM connect_conversations WHERE id = $1::uuid)
       UPDATE connect_conversations c
       SET name = COALESCE($2, c.name), description = COALESCE($3, c.description), updated_at = NOW()
       WHERE c.id = $1::uuid
       RETURNING c.id, c.name, c.description, (SELECT name FROM old) AS "oldName";`,
      [id, name ?? null, description ?? null],
    );
    const updated = res.rows[0];

    await broadcastToConversation(id, "conversation-updated", {
      conversationId: id,
      name: updated.name,
      description: updated.description,
    });
    if (name !== undefined && updated.oldName !== updated.name) {
      await postSystemNote(id, actor, `${me.name || "An admin"} renamed the group to ${updated.name}`);
    } else if (description !== undefined) {
      await postSystemNote(id, actor, `${me.name || "An admin"} changed the group description`);
    }

    return NextResponse.json({ success: true, conversation: { id: updated.id, name: updated.name, description: updated.description } });
  } catch (error) {
    console.error("Error updating group:", error);
    return bad(500, "Failed to update the group");
  }
}

export const PATCH = connectRoute("configuration:write", handlePATCH);
