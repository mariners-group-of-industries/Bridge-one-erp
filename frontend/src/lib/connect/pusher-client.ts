import PusherClient from "pusher-js";

let pusherClientInstance: PusherClient | null = null;

/** Browser Pusher client. Private channels are signed by /api/connect/pusher/auth. */
export function getPusherClient(): PusherClient | null {
  if (typeof window === "undefined") return null;

  const key = process.env.NEXT_PUBLIC_PUSHER_KEY;
  const cluster = process.env.NEXT_PUBLIC_PUSHER_CLUSTER || "ap2";

  if (!key) {
    console.warn("[Pusher Client] Missing NEXT_PUBLIC_PUSHER_KEY");
    return null;
  }

  if (!pusherClientInstance) {
    pusherClientInstance = new PusherClient(key, {
      cluster,
      forceTLS: true,
      channelAuthorization: { endpoint: "/api/connect/pusher/auth", transport: "ajax" },
    });
  }

  return pusherClientInstance;
}

/** Private channel carrying events for one user (new messages, calls, seen receipts, new chats). */
export const userChannel = (userId: string) => `private-user-${userId}`;
/** Private channel for one conversation; only members can subscribe. */
export const chatChannel = (conversationId: string) => `private-chat-${conversationId}`;
/** Online / offline changes (signed-in users only). */
export const PRESENCE_CHANNEL = "private-presence";
