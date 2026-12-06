/**
 * A short two-tone chime made with Web Audio (no sound file to load).
 * Browsers only allow sound after a tap or click on the page: call unlockAudio() from
 * a click handler once. Screens that allow autoplay (the POS desktop app) unlock at once.
 */
let ctx: AudioContext | null = null;

function context(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    ctx = new Ctor();
  }
  return ctx;
}

/** Resolves true when sound can play. */
export async function unlockAudio(): Promise<boolean> {
  const c = context();
  if (!c) return false;
  if (c.state === "suspended") {
    // resume() never settles in some browsers without a user gesture; do not wait forever.
    await Promise.race([c.resume().catch(() => undefined), new Promise((r) => setTimeout(r, 300))]);
  }
  return c.state === "running";
}

/** "Ding-dong": loud enough for a busy counter, short enough not to annoy. */
export function playChime(kind: "ready" | "new" = "ready") {
  const c = context();
  if (!c || c.state !== "running") return;
  const notes = kind === "ready" ? [880, 1318.5] : [660, 880, 660];
  const start = c.currentTime + 0.02;
  notes.forEach((freq, i) => {
    const t = start + i * 0.22;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.5, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    osc.connect(gain).connect(c.destination);
    osc.start(t);
    osc.stop(t + 0.55);
  });
}
