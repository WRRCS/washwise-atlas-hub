export const PHOTO_UNRESOLVED_MS = 30 * 60 * 1000;
export function unresolvedPhotoIds(pending: readonly string[], failed: readonly string[]) { return [...new Set([...pending, ...failed])]; }
export function shouldAlertUnresolvedPhotos(completedAt: string | null, pending: readonly string[], failed: readonly string[], now = Date.now()) {
  return !!completedAt && Number.isFinite(Date.parse(completedAt)) && now - Date.parse(completedAt) >= PHOTO_UNRESOLVED_MS && unresolvedPhotoIds(pending, failed).length > 0;
}
export function turnoNeedsReview(confirmedAt: string | null, confirmedIds: readonly string[], currentIds: readonly string[]) {
  return !confirmedAt || currentIds.some(id => !confirmedIds.includes(id));
}
