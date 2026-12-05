export const SEVERITY_ORDER = Object.freeze({
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
});

export const SEVERITIES = Object.keys(SEVERITY_ORDER);

export function normalizeSeverity(value) {
  const normalized = String(value ?? '').trim().toLowerCase();
  return Object.hasOwn(SEVERITY_ORDER, normalized) ? normalized : 'medium';
}

export function isSeverity(value) {
  return Object.hasOwn(SEVERITY_ORDER, String(value ?? '').trim().toLowerCase());
}

/**
 * True when `severity` is at least as severe as `minimum`.
 * Use minimum = "none" to match nothing.
 */
export function meetsThreshold(severity, minimum) {
  const min = String(minimum ?? '').trim().toLowerCase();
  if (!min || min === 'none') return false;
  if (!isSeverity(min)) return true;

  const target = SEVERITY_ORDER[normalizeSeverity(severity)];
  return target <= SEVERITY_ORDER[min];
}
