import { NextResponse } from "next/server";
import type { Actor } from "@/lib/auth/actor";
import { getConnectPool } from "@/lib/connect/db";
import { bad, canManage, listMembers, loadMe, MAX_GROUP_MEMBERS, postSystemNote, type Params } from "@/lib/connect/groups";
import { broadcastToUsers, isUuid, resolveUserIds } from "@/lib/connect/realtime";
import { connectRoute } from "@/lib/connect/route";

/**
 * Group members.
 *  GET    — the member list (members only).
 *  POST   — add people (group admins only). Body: { memberIds: string[] } — employee or user ids.
 *  DELETE — ?memberId=… removes a member (admins), or the caller leaves the group.
 * A group always keeps at least one admin.
 */

async function handleGET(_req: Request, { params }: Params, actor: Actor) {
  try {
    const { id } = await params;
    const me = await loadMe(id, actor);
    if (me instanceof NextResponse) return me;
    return NextResponse.json({
      success: true,
      members: await listMembers(id),
      myMemberId: me.memberId,
      canManage: me.type === "GROUP" && canManage(me, actor),
    });
  } catch (error) {
    console.error("Error listing group members:", error);
    return bad(500, "Failed to load members");
  }
}

async function handlePOST(req: Request, { params }: Params, actor: Actor) {
  try {
    const { id } = await params;
    const me = await loadMe(id, actor);
    if (me instanceof NextResponse) return me;
    if (me.type !== "GROUP") return bad(400, "Members can only be added to a group.");
    if (!canManage(me, actor)) return bad(403, "Only a group admin can add members.");

    const body = await req.json().catch(() => ({}));
    const ids: unknown = body?.memberIds;
    if (!Array.isArray(ids) || ids.length === 0) return bad(400, "Choose at least one person to add.");
    if (ids.length > 100 || !ids.every(isUuid)) return bad(400, "Invalid member id.");

    const pool = getConnectPool();
    const current = await listMembers(id);
    if (current.length + ids.length > MAX_GROUP_MEMBERS) return bad(400, `A group can have at most ${MAX_GROUP_MEMBERS} members.`);

    const client = await pool.connect();
    const added: { userId: string; name: string }[] = [];
    try {
      await client.query("BEGIN");
      for (const raw of [...new Set(ids as string[])]) {
        // Same resolution as group creation: an employee (with or without a login) or a user.
        const info = await client.query(
          `SELECT e.id AS emp_id, e."userId" AS user_id, e.name FROM employees e
           WHERE e.id = $1::uuid OR e."userId" = $1::uuid
           UNION ALL
           SELECT NULL, u.id, u.name FROM users u WHERE u.id = $1::uuid
           LIMIT 1;`,
          [raw],
        );
        if (!info.rowCount) {
          await client.query("ROLLBACK");
          return bad(404, "A selected person was not found.");
        }
        const userId: string = info.rows[0].user_id || raw;
        const empId: string | null = info.rows[0].emp_id || null;
        const already = current.some((m) => m.userId === userId || (empId && m.employeeId === empId));
        if (already) continue;
        await client.query(
          `INSERT INTO connect_conversation_members (conversation_id, user_id, employee_id, role, joined_at, left_at)
           VALUES ($1::uuid, $2::uuid, $3::uuid, 'MEMBER', NOW(), NULL)
           ON CONFLICT (conversation_id, user_id)
           DO UPDATE SET left_at = NULL, joined_at = NOW(), role = 'MEMBER', employee_id = EXCLUDED.employee_id;`,
          [id, userId, empId],
        );
        added.push({ userId, name: info.rows[0].name || "Colleague" });
      }
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }

    if (added.length > 0) {
      // The new members' chat lists refresh; the group sees who was added.
      await broadcastToUsers(await resolveUserIds(added.map((a) => a.userId)), "conversation-updated", { conversationId: id });
      await postSystemNote(id, actor, `${me.name || "An admin"} added ${added.map((a) => a.name).join(", ")}`);
    }

    return NextResponse.json({ success: true, added: added.length, members: await listMembers(id) });
  } catch (error) {
    console.error("Error adding group members:", error);
    return bad(500, "Failed to add members");
  }
}

async function handleDELETE(req: Request, { params }: Params, actor: Actor) {
  try {
    const { id } = await params;
    const me = await loadMe(id, actor);
    if (me instanceof NextResponse) return me;
    if (me.type !== "GROUP") return bad(400, "Only group members can be removed.");

    const memberId = new URL(req.url).searchParams.get("memberId") || me.memberId;
    if (!isUuid(memberId)) return bad(400, "Invalid member id.");
    const leaving = memberId === me.memberId;
    if (!leaving && !canManage(me, actor)) return bad(403, "Only a group admin can remove members.");

    const members = await listMembers(id);
    const target = members.find((m) => m.memberId === memberId);
    if (!target) return bad(404, "That person is not in this group.");
    const admins = members.filter((m) => m.role === "ADMIN");
    if (target.role === "ADMIN" && admins.length === 1 && members.length > 1) {
      return bad(400, "Make someone else an admin before the last admin leaves the group.");
    }

    await getConnectPool().query(
      `UPDATE connect_conversation_members SET left_at = NOW() WHERE id = $1::uuid AND conversation_id = $2::uuid;`,
      [memberId, id],
    );

    await postSystemNote(id, actor, leaving ? `${target.name} left the group` : `${me.name || "An admin"} removed ${target.name}`);
    // The removed person's chat list drops the group.
    if (target.userId) await broadcastToUsers([String(target.userId)], "conversation-updated", { conversationId: id, removed: true });

    return NextResponse.json({ success: true, members: leaving ? [] : await listMembers(id) });
  } catch (error) {
    console.error("Error removing group member:", error);
    return bad(500, "Failed to remove member");
  }
}

/** PATCH { memberId, role: "ADMIN" | "MEMBER" } — admins promote or demote members. */
async function handlePATCH(req: Request, { params }: Params, actor: Actor) {
  try {
    const { id } = await params;
    const me = await loadMe(id, actor);
    if (me instanceof NextResponse) return me;
    if (me.type !== "GROUP") return bad(400, "Roles exist only in groups.");
    if (!canManage(me, actor)) return bad(403, "Only a group admin can change roles.");

    const body = await req.json().catch(() => ({}));
    const memberId = body?.memberId;
    const role = body?.role === "ADMIN" ? "ADMIN" : body?.role === "MEMBER" ? "MEMBER" : null;
    if (!isUuid(memberId) || !role) return bad(400, "memberId and role are required.");

    const members = await listMembers(id);
    const target = members.find((m) => m.memberId === memberId);
    if (!target) return bad(404, "That person is not in this group.");
    if (role === "MEMBER" && target.role === "ADMIN" && members.filter((m) => m.role === "ADMIN").length === 1) {
      return bad(400, "A group needs at least one admin.");
    }

    await getConnectPool().query(
      `UPDATE connect_conversation_members SET role = $1 WHERE id = $2::uuid AND conversation_id = $3::uuid;`,
      [role, memberId, id],
    );
    return NextResponse.json({ success: true, members: await listMembers(id) });
  } catch (error) {
    console.error("Error changing member role:", error);
    return bad(500, "Failed to change role");
  }
}

export const GET = connectRoute("employees:read", handleGET);
export const POST = connectRoute("configuration:write", handlePOST);
export const PATCH = connectRoute("configuration:write", handlePATCH);
export const DELETE = connectRoute("configuration:write", handleDELETE);
