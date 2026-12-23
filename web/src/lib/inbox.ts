// The inbox's pure parts (docs/design.md 5.2b): where a row leads, how rows fall into days, and how the parameters of a
// message read. Tested without a screen.

/** Older rows name the settings screens by their first addresses; the app keeps them under More */
const MOVED: Record<string, string> = { '/sync': '/more/sync', '/family': '/more/family' };

/** The app's address a row opens: a child's screen, a screen of More, or Home's start */
export function inboxPath(link: string | null): string {
  if (!link) return '/';
  const [path = '', rest = ''] = link.split(/(?=[?#])/);
  const moved = MOVED[path];
  if (moved) return moved + rest;
  return path.startsWith('/s/') || path.startsWith('/more') ? link : '/';
}

/** Rows grouped by the day they came, newest day first, in the reader's time zone */
export function byDay<T extends { at: string }>(rows: readonly T[], tz: string): { day: string; rows: T[] }[] {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  const out: { day: string; rows: T[] }[] = [];
  for (const row of rows) {
    const day = fmt.format(new Date(row.at));
    const last = out.at(-1);
    if (last?.day === day) last.rows.push(row);
    else out.push({ day, rows: [row] });
  }
  return out;
}

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** A message's parameters as the reader reads them: a moment (a pause's end) in their language and time zone */
export function readableParams(
  params: Record<string, string | number> | null,
  tz: string,
  locale: string,
): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(params ?? {}))
    out[key] =
      typeof value === 'string' && ISO_TIME.test(value)
        ? new Intl.DateTimeFormat(locale, {
            timeZone: tz,
            day: 'numeric',
            month: 'long',
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23',
          }).format(new Date(value))
        : value;
  return out;
}
