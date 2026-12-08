// Calendar-date helpers [PURE]. A "date" here is a local calendar day written as
// YYYY-MM-DD. Day differences are computed on the calendar (Date.UTC), so daylight-saving
// changes and time zones cannot shift them (CA-M5).

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

// Local calendar day of a Date object (the caller passes the clock in).
export function localISODate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// True for a real calendar day such as 2026-02-28 (not 2026-02-30, not "2026-2-1").
export function isISODate(value) {
  if (typeof value !== 'string') return false;
  const m = ISO_DATE_RE.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 1970 || y > 9999 || mo < 1 || mo > 12 || d < 1) return false;
  const daysInMonth = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return d <= daysInMonth;
}

function dayNumber(iso) {
  const m = ISO_DATE_RE.exec(iso);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000;
}

// Whole calendar days from a to b (b - a). Both must pass isISODate.
export function dayDiff(a, b) {
  if (!isISODate(a) || !isISODate(b)) throw new RangeError(`dayDiff needs YYYY-MM-DD dates, got ${a} and ${b}`);
  return dayNumber(b) - dayNumber(a);
}
