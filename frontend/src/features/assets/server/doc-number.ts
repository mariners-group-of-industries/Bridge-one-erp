/**
 * Next document number for a prefix (e.g. "TRF-2026-" → "TRF-2026-00042"): one more than
 * the highest number already used with that prefix. Counting rows instead repeats numbers
 * after a delete and never restarts per year, which breaks the unique number.
 * `findLast` returns the highest existing number with the prefix (ordered descending).
 */
export async function nextDocNo(prefix: string, pad: number, findLast: (prefix: string) => Promise<string | null | undefined>): Promise<string> {
  const last = await findLast(prefix);
  const n = (Number(last?.slice(prefix.length)) || 0) + 1;
  return `${prefix}${String(n).padStart(pad, "0")}`;
}
