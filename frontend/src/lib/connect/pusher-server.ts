import Pusher from "pusher";

let pusherServerInstance: Pusher | null = null;

/** Server-side Pusher client. Credentials come only from the environment — never from code. */
export function getPusherServer(): Pusher | null {
  const appId = process.env.PUSHER_APP_ID;
  const key = process.env.PUSHER_KEY;
  const secret = process.env.PUSHER_SECRET;
  const cluster = process.env.PUSHER_CLUSTER || "ap2";

  if (!appId || !key || !secret) {
    console.warn("[Pusher Server] Missing PUSHER_APP_ID / PUSHER_KEY / PUSHER_SECRET");
    return null;
  }

  if (!pusherServerInstance) {
    pusherServerInstance = new Pusher({ appId, key, secret, cluster, useTLS: true });
  }

  return pusherServerInstance;
}
