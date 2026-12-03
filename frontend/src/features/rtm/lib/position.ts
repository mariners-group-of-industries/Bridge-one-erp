/** The phone's GPS position, or why it could not be read (browser only). */
export type Position = { latitude: number; longitude: number; accuracy: number };

export function readPosition(timeoutMs = 15_000): Promise<Position> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject(new Error("This browser cannot share its location."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: p.coords.accuracy }),
      (error) =>
        reject(
          new Error(
            error.code === error.PERMISSION_DENIED
              ? "Location access is blocked. Allow location for this site in the browser settings."
              : error.code === error.TIMEOUT
                ? "The location took too long. Move to open sky and try again."
                : "The location is not available right now.",
          ),
        ),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 30_000 },
    );
  });
}

/** The position if it can be read quickly, else nothing (saving never waits on it). */
export const tryPosition = (timeoutMs = 6_000) => readPosition(timeoutMs).catch(() => undefined);
