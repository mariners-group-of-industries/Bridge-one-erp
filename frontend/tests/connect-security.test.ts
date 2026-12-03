import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Bridge Connect security rules: private Pusher channels, members-only chats and
 * call signals, upload allow-list, file read access and no placeholder user ids.
 * The Connect SQL pool, Pusher and the session are faked.
 */

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const CONV = "33333333-3333-4333-8333-333333333333";

const state = vi.hoisted(() => ({
  member: true,
  convExists: true,
  sqlLog: [] as string[],
  triggers: [] as { channels: string[]; event: string }[],
  stored: new Map<string, Uint8Array>(),
  myRole: "ADMIN" as "ADMIN" | "MEMBER",
  members: [] as { memberId: string; userId: string; employeeId: string | null; name: string; role: "ADMIN" | "MEMBER" }[],
}));

vi.mock("@/lib/auth/actor", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/actor")>()),
  requireActor: async () => ({ id: ME, name: "Me", role: "USER", isMaster: false, permissions: new Set(), companyScope: "ALL" }),
}));
vi.mock("@/lib/audit/record", () => ({ auditRequest: async () => undefined }));
vi.mock("@/lib/storage/r2", () => ({ r2ConfigFromEnv: () => null, R2Storage: class {} }));
vi.mock("@/lib/storage", () => ({
  getStorage: () => ({
    put: async (key: string, data: Uint8Array) => void state.stored.set(key, data),
    get: async (key: string) => state.stored.get(key) ?? null,
    delete: async () => undefined,
  }),
}));
vi.mock("@/lib/connect/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/connect/auth")>()),
  getConnectAuthUser: async () => ({ id: ME, name: "Me", role: "member" }),
}));
vi.mock("@/lib/connect/pusher-server", () => ({
  getPusherServer: () => ({
    trigger: async (channels: string | string[], event: string) => {
      state.triggers.push({ channels: ([] as string[]).concat(channels), event });
    },
    authorizeChannel: (socketId: string, channel: string) => ({ auth: `key:${socketId}:${channel}` }),
  }),
}));
vi.mock("@/lib/connect/db", () => {
  const query = async (sql: string, params: unknown[] = []) => {
      state.sqlLog.push(sql);
      if (sql.includes(`cm.id AS "memberId", cm.role`)) {
        return state.member
          ? { rowCount: 1, rows: [{ type: "GROUP", memberId: "m-me", role: state.myRole, name: "Me" }] }
          : { rowCount: 1, rows: [{ type: "GROUP", memberId: null }] };
      }
      if (sql.includes("ORDER BY (cm.role = 'ADMIN') DESC")) return { rowCount: state.members.length, rows: state.members };
      if (sql.includes("FROM employees e") && sql.includes("UNION ALL")) {
        return { rowCount: 1, rows: [{ emp_id: params[0], user_id: OTHER, name: "Other" }] };
      }
      if (sql.includes("SELECT u.id::text AS uid")) return { rowCount: 1, rows: (params[0] as string[]).map((uid) => ({ uid })) };
      if (sql.includes("RETURNING id, created_at")) return { rowCount: 1, rows: [{ id: "msg", created_at: new Date() }] };
      if (sql.includes(`AS "isMember"`)) {
        return state.convExists ? { rowCount: 1, rows: [{ type: "GROUP", isMember: state.member }] } : { rowCount: 0, rows: [] };
      }
      if (sql.includes("COALESCE(cm.user_id, e.\"userId\")")) return { rowCount: 2, rows: [{ uid: ME }, { uid: OTHER }] };
      return { rowCount: 0, rows: [] };
  };
  return { getConnectPool: () => ({ query, connect: async () => ({ query, release: () => undefined }) }) };
});

import { POST as pusherAuth } from "@/app/api/connect/pusher/auth/route";
import { GET as readMessages, POST as sendMessage } from "@/app/api/connect/conversations/[id]/messages/route";
import { POST as markRead } from "@/app/api/connect/conversations/[id]/read/route";
import { GET as getSignal, POST as sendSignal } from "@/app/api/connect/calls/signal/route";
import { POST as upload } from "@/app/api/connect/upload/route";
import { GET as serveFile } from "@/app/api/storage/[...key]/route";
import { checkConnectFile } from "@/lib/connect/files";
import { isValidUuid } from "@/lib/connect/auth";
import { POST as muteChat } from "@/app/api/connect/conversations/[id]/mute/route";
import { PATCH as editGroup } from "@/app/api/connect/conversations/[id]/route";
import { DELETE as removeMember, GET as listMembers, POST as addMembers } from "@/app/api/connect/conversations/[id]/members/route";

const ctx = (params: Record<string, unknown> = {}) => ({ params: Promise.resolve(params) }) as never;
const json = (url: string, body: unknown) =>
  new Request(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const form = (channel: string) =>
  new Request("http://localhost/api/connect/pusher/auth", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ socket_id: "123.456", channel_name: channel }).toString(),
  });
const png = () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

beforeEach(() => {
  state.member = true;
  state.convExists = true;
  state.sqlLog = [];
  state.triggers = [];
  state.stored.clear();
  state.myRole = "ADMIN";
  state.members = [
    { memberId: "m-me", userId: ME, employeeId: null, name: "Me", role: "ADMIN" },
  ];
});

describe("Pusher private channel auth", () => {
  it("signs only the user's own channel", async () => {
    expect((await pusherAuth(form(`private-user-${ME}`), ctx())).status).toBe(200);
    expect((await pusherAuth(form(`private-user-${OTHER}`), ctx())).status).toBe(403);
  });

  it("signs a chat channel only for members", async () => {
    expect((await pusherAuth(form(`private-chat-${CONV}`), ctx())).status).toBe(200);
    state.member = false;
    expect((await pusherAuth(form(`private-chat-${CONV}`), ctx())).status).toBe(403);
  });

  it("refuses public or unknown channels", async () => {
    expect((await pusherAuth(form("connect-global"), ctx())).status).toBe(403);
    expect((await pusherAuth(form("private-chat-not-a-uuid"), ctx())).status).toBe(403);
  });
});

describe("Conversation membership", () => {
  it("non-members cannot read a group", async () => {
    state.member = false;
    const res = await readMessages(new Request(`http://localhost/api/connect/conversations/${CONV}/messages`), ctx({ id: CONV }));
    expect(res.status).toBe(403);
  });

  it("non-members cannot post to a group and are not auto-joined", async () => {
    state.member = false;
    const res = await sendMessage(json(`http://localhost/x`, { bodyText: "hi" }), ctx({ id: CONV }));
    expect(res.status).toBe(403);
    expect(state.sqlLog.some((s) => s.includes("INSERT INTO connect_conversation_members"))).toBe(false);
  });

  it("non-members cannot mark read or broadcast a seen receipt", async () => {
    state.member = false;
    const res = await markRead(new Request("http://localhost/x", { method: "POST" }), ctx({ id: CONV }));
    expect(res.status).toBe(403);
    expect(state.triggers).toHaveLength(0);
  });

  it("seen receipts go to private channels only", async () => {
    const res = await markRead(new Request("http://localhost/x", { method: "POST" }), ctx({ id: CONV }));
    expect(res.status).toBe(200);
    const channels = state.triggers.flatMap((t) => t.channels);
    expect(channels).toEqual(expect.arrayContaining([`private-chat-${CONV}`, `private-user-${ME}`, `private-user-${OTHER}`]));
    expect(channels.every((c) => c.startsWith("private-"))).toBe(true);
  });

  it("rejects a malformed reply id instead of rewriting it", async () => {
    const res = await sendMessage(json("http://localhost/x", { bodyText: "hi", replyToId: "nope" }), ctx({ id: CONV }));
    expect(res.status).toBe(400);
  });

  it("rejects attachments that are not the sender's own uploads", async () => {
    for (const att of [
      { fileKey: `connect/${OTHER}_aaaa.png`, name: "x.png" },
      { fileKey: "javascript:alert(1)", url: "javascript:alert(1)", name: "x" },
      { fileKey: `connect/${ME}_aaaa.html`, name: "x.html" },
    ]) {
      const res = await sendMessage(json("http://localhost/x", { bodyText: "", attachments: [att] }), ctx({ id: CONV }));
      expect(res.status).toBe(400);
    }
  });
});

describe("Call signals", () => {
  it("non-members can neither send nor read a call signal", async () => {
    state.member = false;
    const post = await sendSignal(json("http://localhost/x", { conversationId: CONV, type: "call-request" }), ctx());
    expect(post.status).toBe(403);
    const get = await getSignal(new Request(`http://localhost/x?conversationId=${CONV}`), ctx());
    expect(get.status).toBe(403);
    expect(state.triggers).toHaveLength(0);
  });

  it("members' signals go to private channels and the SDP is stored in the database", async () => {
    const res = await sendSignal(
      json("http://localhost/x", { conversationId: CONV, type: "call-request", sdp: { type: "offer", sdp: "v=0" } }),
      ctx(),
    );
    expect(res.status).toBe(200);
    expect(state.sqlLog.some((s) => s.includes("INSERT INTO connect_call_sdp"))).toBe(true);
    expect(state.triggers.flatMap((t) => t.channels).every((c) => c.startsWith("private-"))).toBe(true);
  });

  it("rejects unknown signal types", async () => {
    const res = await sendSignal(json("http://localhost/x", { conversationId: CONV, type: "evil" }), ctx());
    expect(res.status).toBe(400);
  });
});

describe("Uploads and file access", () => {
  it("allows only listed types whose content matches", () => {
    expect("error" in checkConnectFile("page.html", "text/html", new Uint8Array([60]))).toBe(true);
    expect("error" in checkConnectFile("logo.svg", "image/svg+xml", new Uint8Array([60]))).toBe(true);
    expect("error" in checkConnectFile("fake.png", "image/png", new Uint8Array([60, 104, 116]))).toBe(true);
    expect(checkConnectFile("ok.png", "image/png", png())).toEqual({ contentType: "image/png", ext: "png" });
    expect(checkConnectFile("voice.webm", "audio/webm;codecs=opus", new Uint8Array([1, 2]))).toMatchObject({ ext: "webm" });
  });

  it("stores an upload in object storage and serves it to its uploader only", async () => {
    const fd = new FormData();
    fd.append("file", new File([png()], "photo.png", { type: "image/png" }));
    const res = await upload(new Request("http://localhost/x", { method: "POST", body: fd }), ctx());
    expect(res.status).toBe(200);
    const { attachment } = await res.json();
    expect(attachment.fileKey.startsWith(`connect/${ME}_`)).toBe(true);
    expect(attachment.url).toBe(`/api/storage/${attachment.fileKey}`);

    const mine = await serveFile(new Request("http://localhost/x"), ctx({ key: attachment.fileKey.split("/") }));
    expect(mine.status).toBe(200);
    expect(mine.headers.get("X-Content-Type-Options")).toBe("nosniff");

    // Someone else's file that was never shared with me
    const otherKey = `connect/${OTHER}_bbbb.png`;
    state.stored.set(otherKey, png());
    const theirs = await serveFile(new Request("http://localhost/x"), ctx({ key: otherKey.split("/") }));
    expect(theirs.status).toBe(404);
  });

  it("refuses an HTML upload", async () => {
    const fd = new FormData();
    fd.append("file", new File(["<script>alert(1)</script>"], "x.html", { type: "text/html" }));
    const res = await upload(new Request("http://localhost/x", { method: "POST", body: fd }), ctx());
    expect(res.status).toBe(415);
    expect(state.stored.size).toBe(0);
  });
});

describe("User ids", () => {
  it("does not map an invalid id to another account", () => {
    expect(isValidUuid("not-a-uuid")).toBe(false);
    expect(isValidUuid(ME)).toBe(true);
  });
});

describe("Group members", () => {
  const EMP = "44444444-4444-4444-8444-444444444444";
  const url = `http://localhost/api/connect/conversations/${CONV}/members`;

  it("only members can see the member list", async () => {
    expect((await listMembers(new Request(url), ctx({ id: CONV }))).status).toBe(200);
    state.member = false;
    expect((await listMembers(new Request(url), ctx({ id: CONV }))).status).toBe(403);
  });

  it("an admin adds a colleague, who is told about the group", async () => {
    const res = await addMembers(json(url, { memberIds: [EMP] }), ctx({ id: CONV }));
    expect(res.status).toBe(200);
    expect(state.sqlLog.some((s) => s.includes("INSERT INTO connect_conversation_members"))).toBe(true);
    expect(state.triggers.some((t) => t.event === "conversation-updated")).toBe(true);
  });

  it("a plain member cannot add or remove people", async () => {
    state.myRole = "MEMBER";
    state.members.push({ memberId: "m-other", userId: OTHER, employeeId: null, name: "Other", role: "MEMBER" });
    expect((await addMembers(json(url, { memberIds: [EMP] }), ctx({ id: CONV }))).status).toBe(403);
    const del = await removeMember(new Request(`${url}?memberId=55555555-5555-4555-8555-555555555555`, { method: "DELETE" }), ctx({ id: CONV }));
    expect(del.status).toBe(403);
  });

  it("rejects invalid ids", async () => {
    expect((await addMembers(json(url, { memberIds: ["nope"] }), ctx({ id: CONV }))).status).toBe(400);
  });

  it("the last admin cannot leave while others remain", async () => {
    state.members = [
      { memberId: "66666666-6666-4666-8666-666666666666", userId: ME, employeeId: null, name: "Me", role: "ADMIN" },
      { memberId: "m-other", userId: OTHER, employeeId: null, name: "Other", role: "MEMBER" },
    ];
    const res = await removeMember(
      new Request(`${url}?memberId=66666666-6666-4666-8666-666666666666`, { method: "DELETE" }),
      ctx({ id: CONV }),
    );
    expect(res.status).toBe(400);
  });
});

describe("Later fixes", () => {
  it("signs the presence channel for signed-in users", async () => {
    expect((await pusherAuth(form("private-presence"), ctx())).status).toBe(200);
  });

  it("refuses an ERP card for a record that cannot be looked up", async () => {
    const res = await sendMessage(
      json("http://localhost/x", { bodyText: "", erpRecordType: "PURCHASE_ORDER", erpRecordId: "fake", erpRecordData: { amount: "৳ 1,000,000" } }),
      ctx({ id: CONV }),
    );
    expect(res.status).toBe(400);
    expect(state.sqlLog.some((s) => s.includes("INSERT INTO connect_messages"))).toBe(false);
  });

  it("pages older messages only with a valid cursor", async () => {
    const res = await readMessages(new Request(`http://localhost/x?before=bad`), ctx({ id: CONV }));
    expect(res.status).toBe(400);
  });

  it("mute is saved per member and only by members", async () => {
    const ok = await muteChat(json("http://localhost/x", { muted: true }), ctx({ id: CONV }));
    expect(ok.status).toBe(200);
    expect(state.sqlLog.some((s) => s.includes("SET is_muted"))).toBe(true);
    expect((await muteChat(json("http://localhost/x", { muted: "yes" }), ctx({ id: CONV }))).status).toBe(400);
    state.member = false;
    expect((await muteChat(json("http://localhost/x", { muted: true }), ctx({ id: CONV }))).status).toBe(403);
  });

  it("only a group admin can rename the group", async () => {
    state.myRole = "MEMBER";
    expect((await editGroup(json("http://localhost/x", { name: "new" }), ctx({ id: CONV }))).status).toBe(403);
    state.myRole = "ADMIN";
    expect((await editGroup(json("http://localhost/x", { name: "  " }), ctx({ id: CONV }))).status).toBe(400);
  });
});
