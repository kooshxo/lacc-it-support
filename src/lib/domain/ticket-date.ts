const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;

export function submittedWithinLast14Days(createdAt: string, now = Date.now()): boolean {
  const submittedAt = Date.parse(createdAt);
  return Number.isFinite(submittedAt) && submittedAt >= now - FOURTEEN_DAYS_MS && submittedAt <= now;
}
