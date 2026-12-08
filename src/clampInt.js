// Round n down to an integer and keep it between min and max (inclusive).
export function clampInt(n, min, max) {
  return Math.min(max, Math.max(min, Math.floor(n)));
}
