import { shortDate } from '@marksy/core';
import { useQueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { api, data } from '../../api/client';
import type { SyncStatus } from '../../api/queries';
import { useMe, useSyncRuns, useSyncStatus } from '../../api/queries';
import { Frame } from '../../app/Frame';
import { BottomSheet, SheetOption } from '../../components/BottomSheet';
import { Button } from '../../components/Field';
import { BackIcon } from '../../components/icons';
import { dateStyle, intlLocale, useT } from '../../i18n';
import { roman } from '../../lib/period';
import { formatTime } from '../../lib/time';
import { whenText } from '../../lib/when';

// Sync (sync.title; docs/design.md 5.6, 10.4, D22, D55): one block per diary account of the family, each with its state
// card (status, the last data, the last attempt and its outcome, failures in a row, the next run and why, today's
// window and whose school day makes it, a plain note when something is wrong), what the next run will take, the term's
// re-scan, changes in the diary's API, "Refresh now" (sync.refresh) and "Check the history again"
// (sync.rescan.button) (both within the one-login-per-interval budget), and the run log. When the diary refused the
// login (ux-principles D71) the card shows the diary's own answer (sync.answer: its code, and its text behind "Show the
// answer", the login and password masked), the main button is "Try to sign in again" (sync.retry, one login within the
// same budget) and the second one leads to Family (family.title) for a new password. Times are the school's.

type Account = SyncStatus['accounts'][number];
type Plan = NonNullable<Account['plan']>;
type TermRow = Plan['terms'][number]['terms'][number];

/** "Quarter I" (period.termN.*) from the term's kind and number */
const termName = (t: TFunction, x: Pick<TermRow, 'kind' | 'index'>) =>
  t(`period.termN.${x.kind}`, { roman: roman(x.index) });

/** "in progress", "waiting for finals, closes on 7 Nov", "closed" (sync.term.*, D61) */
function termStateText(t: TFunction, x: TermRow): string {
  if (x.state === 'current') return t('sync.term.current');
  if (x.state === 'waiting' && x.closesOn) return t('sync.term.waiting', { date: shortDate(x.closesOn, dateStyle()) });
  return t('sync.term.closed');
}

const TONE: Record<Account['status'], string> = {
  ok: 'text-band-good-fg',
  loading: 'text-accent',
  stale: 'text-band-low-fg',
  paused: 'text-band-low-fg',
  auth_failed: 'text-band-critical-fg',
  blocked: 'text-band-critical-fg',
  needs_2fa: 'text-band-critical-fg',
};

function Kv({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1 text-[13.5px]">
      <span className="text-ink3">{label}</span>
      <b className="text-right">{children}</b>
    </div>
  );
}

function Card({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5 rounded-lg bg-surface px-4 py-3.5 shadow-card">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-h2">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function SyncScreen() {
  const t = useT();
  const navigate = useNavigate();
  const queries = useQueryClient();
  const me = useMe();
  const status = useSyncStatus();
  const runs = useSyncRuns();
  const [message, setMessage] = useState<string | null>(null);
  const [rescanFor, setRescanFor] = useState<Account | null>(null);
  const kids = me.data?.students ?? [];
  const tz = kids[0]?.timezone ?? 'UTC';
  const locale = intlLocale();
  const nameOf = (id: string) => kids.find((k) => k.id === id)?.name ?? '';
  const names = (ids: readonly string[]) => ids.map(nameOf).filter(Boolean).join(', ');
  // a diary's times in its own children's time zone (a family's diaries may be in different countries)
  const tzOf = (a: Account) => kids.find((k) => a.studentIds.includes(k.id))?.timezone ?? tz;
  const at = (d: string | Date | null, zone = tz) => (d ? whenText(t, d, zone) : t('sync.never'));
  const reload = () =>
    queries.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'sync-status' || q.queryKey[0] === 'sync-runs' });

  /** "Refresh now" (sync.refresh), or after a refused login one more try (sync.retry): the same budget, the same words */
  const refresh = async (a: Account, retry = false) => {
    setMessage(null);
    let res;
    try {
      res = await data(api.POST(retry ? '/api/sync/retry' : '/api/sync/run', { body: { accountId: a.id } }));
    } catch {
      setMessage(t('sync.failed'));
      return;
    }
    setMessage(
      res.started
        ? t('sync.refresh.started')
        : res.reason === 'interval' && res.retryAt
          ? t('sync.refresh.later', { at: formatTime(res.retryAt, tzOf(a), locale) })
          : res.reason === 'demo'
            ? t('sync.refresh.demo')
            : res.reason === 'off'
              ? t('sync.refresh.off')
              : t('sync.refresh.action'),
    );
    await reload();
  };
  const ack = async (id: string) => {
    try {
      await data(api.POST('/api/sync/drift/{id}/ack', { params: { path: { id } } }));
    } catch {
      setMessage(t('sync.failed'));
    }
    await reload();
  };

  const nextText = (a: Account) => {
    const n = a.plan?.next;
    if (!n) return '—';
    switch (n.kind) {
      case 'now':
        return t('sync.next.now');
      case 'soon':
        return t('sync.next.soon');
      case 'at':
        return n.at ? t('sync.next.at', { when: at(n.at, tzOf(a)) }) : '—';
      case 'paused':
        return n.at ? t('sync.next.paused', { when: at(n.at, tzOf(a)) }) : t('sync.next.pausedPlain');
      case 'action':
        return t('sync.next.action');
      case 'offline':
        return t('sync.next.offline');
      default: {
        // the next school day: its date (and time) when the planner knows it, the general words only when not
        if (!n.date) return t('sync.next.nextSchoolDay');
        const day = shortDate(n.date, dateStyle(), { weekday: true });
        if (n.afterHolidays) return t('sync.next.afterHolidays', { when: day });
        return n.at ? t('sync.next.at', { when: at(n.at, tzOf(a)) }) : day;
      }
    }
  };

  const block = (a: Account) => {
    const p = a.plan;
    const zone = tzOf(a);
    const refused = a.status === 'auth_failed' || a.status === 'blocked' || a.status === 'needs_2fa';
    // a refused password or a block may have been the diary's hiccup: one more try per refusal (D71, the server says
    // whether it is left); a code is never retried
    const retryable = a.retryLeft;
    const retrySpent = (a.status === 'auth_failed' || a.status === 'blocked') && !a.retryLeft;
    const allowedAt = a.nextAllowedAt && new Date(a.nextAllowedAt) > new Date() ? a.nextAllowedAt : null;
    const weeks = Object.entries(p?.sets ?? {}).filter(([, n]) => n > 0);
    const total = weeks.reduce((s, [, n]) => s + n, 0);
    return (
      <div key={a.id} className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between gap-2 pt-1">
          <b className="text-[15px]">
            {a.label} · {a.providerName}
          </b>
          <span className="text-small text-ink3">{names(a.studentIds)}</span>
        </div>
        <Card
          title={t('sync.state')}
          aside={<b className={`text-[13px] ${TONE[a.status]}`}>{t(`sync.status.${a.status}`)}</b>}
        >
          <Kv label={t('sync.lastData')}>{at(a.lastSuccessAt, zone)}</Kv>
          <Kv label={t('sync.lastAttempt')}>
            {a.lastRun
              ? `${at(a.lastRun.startedAt, zone)} · ${t(`sync.outcome.${a.lastRun.status}`, { defaultValue: a.lastRun.status })}`
              : t('sync.never')}
          </Kv>
          {a.consecutiveFailures > 0 && <Kv label={t('sync.failures')}>{a.consecutiveFailures}</Kv>}
          <Kv label={t('sync.next')}>{nextText(a)}</Kv>
          <Kv label={t('sync.window')}>
            {p?.window
              ? t('sync.window.today', { from: p.window.from, to: p.window.to, who: names(p.windowStudentIds) })
              : t('sync.window.none')}
          </Kv>
          {a.status !== 'ok' && a.status !== 'loading' && (
            <span className="pt-1 text-small text-ink3">{t(`sync.note.${a.status}`)}</span>
          )}
          {a.lastAnswer && <DiaryAnswer answer={a.lastAnswer} when={at(a.lastAnswer.at, zone)} />}
        </Card>
        {total > 0 && (
          <Card title={t('sync.plan')}>
            {weeks.map(([set, n]) => (
              <Kv key={set} label={t(`sync.set.${set}`)}>
                {t('sync.weeks', { count: n })}
              </Kv>
            ))}
            <span className="pt-1 text-small text-ink3">
              {t('sync.plan.note', { count: Math.min(total, p?.maxRequestsPerRun ?? total) })}
            </span>
          </Card>
        )}
        {p && (
          <Card title={t('sync.rescan')} aside={<span className="text-small text-ink3">{t('sync.rescan.when')}</span>}>
            <Kv label={t('sync.rescan.lastFull')}>{p.rescan.lastFullAt ? at(p.rescan.lastFullAt, zone) : '—'}</Kv>
            <Kv label={t('sync.rescan.oldest')}>
              {p.rescan.oldestVerifiedAt ? at(p.rescan.oldestVerifiedAt, zone) : '—'}
            </Kv>
            <span className="pt-1 text-small text-ink3">{t('sync.rescan.note')}</span>
            {/* each term's state (D61): in progress, waiting for its finals until it closes, closed */}
            {p.terms.flatMap((c) =>
              c.terms.map((x) => (
                <Kv
                  key={x.id}
                  label={p.terms.length > 1 ? `${nameOf(c.studentId)} · ${termName(t, x)}` : termName(t, x)}
                >
                  {termStateText(t, x)}
                </Kv>
              )),
            )}
            {p.terms.some((c) => c.terms.some((x) => x.state !== 'current')) && (
              <span className="pt-1 text-small text-ink3">{t('sync.term.note')}</span>
            )}
          </Card>
        )}
        {p && p.drift.length > 0 && (
          <Card
            title={t('sync.drift')}
            aside={<b className="text-[13px] text-band-low-fg">{t('sync.drift.count', { count: p.drift.length })}</b>}
          >
            {p.drift.map((d) => (
              <div key={d.id} className="flex flex-col gap-0.5 border-t border-line py-2 first:border-t-0">
                <b className="text-[13.5px]">
                  {t(`sync.drift.kind.${d.kind}`, { defaultValue: d.kind })}:{' '}
                  <code className="text-[12.5px]">{d.path}</code>
                </b>
                <span className="text-small text-ink3">
                  {t('sync.drift.seen', { endpoint: d.endpoint, when: at(d.firstSeenAt, zone), count: d.count })}
                </span>
                <button
                  type="button"
                  onClick={() => void ack(d.id)}
                  className="self-start py-1 text-[13px] font-bold text-accent"
                >
                  {t('sync.drift.ack')}
                </button>
              </div>
            ))}
          </Card>
        )}
        {retryable && (
          <>
            <Button type="button" ghost={!!allowedAt} onClick={() => void refresh(a, true)}>
              {allowedAt ? t('sync.retry.allowedAt', { at: formatTime(allowedAt, zone, locale) }) : t('sync.retry')}
            </Button>
            <span className="-mt-1 text-small text-ink3">{t('sync.retry.note')}</span>
          </>
        )}
        {retrySpent && <span className="text-small text-ink3">{t('sync.retry.spent')}</span>}
        {refused ? (
          <Button type="button" ghost={retryable} onClick={() => navigate('/more/family')}>
            {t('sync.newPassword')}
          </Button>
        ) : (
          <Button type="button" ghost={!!allowedAt} onClick={() => void refresh(a)}>
            {allowedAt ? t('sync.refresh.allowedAt', { at: formatTime(allowedAt, zone, locale) }) : t('sync.refresh')}
          </Button>
        )}
        {!refused && (
          <Button type="button" ghost onClick={() => setRescanFor(a)}>
            {t('sync.rescan.button')}
          </Button>
        )}
      </div>
    );
  };

  const others = status.data?.students.filter((s) => s.readThrough === 'otherFamily') ?? [];
  return (
    <Frame studentId={null}>
      <header className="flex items-center gap-2 px-5 pt-1.5 pb-3">
        <button
          type="button"
          onClick={() => navigate('/more')}
          aria-label={t('app.back')}
          className="relative -ml-2 grid size-9 place-items-center text-ink2 after:absolute after:-inset-1"
        >
          <BackIcon size={22} />
        </button>
        <h1 className="text-h1">{t('sync.title')}</h1>
      </header>
      <main className="flex flex-col gap-4 px-5 pb-5">
        {!status.data && <p className="text-ink3">{status.isError ? t('app.error') : t('app.loading')}</p>}
        {message && (
          <p role="status" className="m-0 text-small font-semibold text-accent">
            {message}
          </p>
        )}
        {status.data && status.data.accounts.length === 0 && others.length === 0 && (
          <p className="m-0 text-ink3">{t('sync.noAccounts')}</p>
        )}
        {status.data?.accounts.map(block)}
        {others.map((s) => (
          <Card key={s.id} title={nameOf(s.id)}>
            <span className="text-small text-ink3">{t('sync.otherFamily', { when: at(s.lastSuccessAt) })}</span>
          </Card>
        ))}
        {(runs.data?.length ?? 0) > 0 && (
          <Card title={t('sync.log')} aside={<span className="text-small text-ink3">{t('sync.log.kept')}</span>}>
            {runs.data!.map((r) => (
              <div
                key={r.id}
                className="flex items-baseline gap-2 border-t border-line py-1.5 text-[13px] first:border-t-0"
              >
                <i
                  className={`size-2 flex-none rounded-pill ${r.status === 'success' ? 'bg-band-good-fg' : r.status === 'failed' ? 'bg-band-critical-fg' : 'bg-ink3/55'}`}
                />
                <b className="whitespace-nowrap">{at(r.startedAt)}</b>
                <span className="text-ink3">
                  {[
                    t(`sync.kind.${r.kind}`, { defaultValue: r.kind }),
                    t(`sync.outcome.${r.status}`, { defaultValue: r.status }),
                    r.requests ? t('sync.requests', { count: r.requests }) : null,
                    // the diary's code when it refused, so a run of refusals reads at a glance (D71)
                    r.answer ? t('sync.answer.code', { status: r.answer.status }) : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
            ))}
          </Card>
        )}
        <p className="m-0 text-center text-small text-ink3">{t('sync.footer')}</p>
      </main>
      {rescanFor && (
        <RescanSheet
          account={rescanFor}
          names={nameOf}
          termKind={kids.find((k) => rescanFor.studentIds.includes(k.id))?.capabilities.terms ?? 'none'}
          onClose={() => setRescanFor(null)}
          onDone={(text) => {
            setRescanFor(null);
            setMessage(text);
            void reload();
          }}
        />
      )}
    </Frame>
  );
}

/**
 * "The diary's answer" (sync.answer, ux-principles D71): the code and when, then the text as the diary sent it behind
 * "Show the answer", with the login and password masked by the server (•••), so an adult can tell a wrong password
 * from "too many attempts" or a maintenance page before deciding to try again or to enter a new password.
 */
function DiaryAnswer({ answer, when }: { answer: NonNullable<Account['lastAnswer']>; when: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col gap-1 border-t border-line pt-2">
      <Kv label={t('sync.answer')}>
        {t('sync.answer.code', { status: answer.status })} · {when}
      </Kv>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="self-start py-1 text-[13px] font-bold text-accent"
      >
        {t(open ? 'sync.answer.hide' : 'sync.answer.show')}
      </button>
      {open && (
        <>
          <pre className="m-0 max-h-60 overflow-auto rounded-md bg-surface2 px-3 py-2 text-[12.5px] break-all whitespace-pre-wrap">
            {answer.text || t('sync.answer.empty')}
          </pre>
          <span className="text-small text-ink3">{t('sync.answer.note')}</span>
        </>
      )}
    </div>
  );
}

/**
 * "Check the history again" (sync.rescan.button): whom and which period (the current term, one finished term, the
 * school year), with how many weeks that reads again and about how many runs it takes; the weeks are read again by the
 * next runs (10.4). A finished term's marks are never removed by it, only added to or changed (D61).
 */
function RescanSheet({
  account,
  names,
  termKind,
  onClose,
  onDone,
}: {
  account: Account;
  names: (id: string) => string;
  /** the children's term kind: the word for «the current term» comes from it, never typed */
  termKind: string;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const t = useT();
  const [who, setWho] = useState<string | null>(null);
  /** term: the current one; a number: that finished term; year: the school year */
  const [period, setPeriod] = useState<'term' | 'year' | number>('term');
  const kids = (account.plan?.terms ?? []).filter((c) => !who || c.studentId === who);
  const finished = new Map<number, TermRow>();
  for (const c of kids)
    for (const x of c.terms) if (x.state !== 'current' && !finished.has(x.index)) finished.set(x.index, x);
  const current = kids.flatMap((c) => c.terms).find((x) => x.state === 'current');
  // what the choice reads again, for every child chosen
  const chosen = kids.map((c) =>
    period === 'year'
      ? { weeks: c.yearWeeks, requests: c.yearRequests }
      : (c.terms.find((x) =>
          period === 'term' ? x.state === 'current' : x.index === period && x.state !== 'current',
        ) ?? {
          weeks: 0,
          requests: 0,
        }),
  );
  const weeks = chosen.reduce((s, x) => s + x.weeks, 0);
  const requests = chosen.reduce((s, x) => s + x.requests, 0);
  const runs = requests ? Math.ceil(requests / Math.max(1, account.plan?.rescanPerRun ?? requests)) : 0;
  const go = async () => {
    const body =
      typeof period === 'number'
        ? { accountId: account.id, period: 'finished' as const, termIndex: period }
        : { accountId: account.id, period };
    try {
      const res = await data(
        api.POST('/api/sync/rescan', { body: { ...body, ...(who ? { studentIds: [who] } : {}) } }),
      );
      onDone(res.reason === 'demo' ? t('sync.refresh.demo') : t('sync.rescan.queued', { count: res.weeks }));
    } catch {
      onDone(t('sync.failed'));
    }
  };
  return (
    <BottomSheet open onClose={onClose} label={t('sync.rescan.button')}>
      <span className="text-label text-ink3 uppercase">{t('sync.rescan.button')}</span>
      <span className="text-small text-ink3">{t('sync.rescan.who')}</span>
      <SheetOption title={t('sync.rescan.everyone')} selected={who === null} onSelect={() => setWho(null)} />
      {account.studentIds.map((id) => (
        <SheetOption key={id} title={names(id)} selected={who === id} onSelect={() => setWho(id)} />
      ))}
      <span className="pt-1 text-small text-ink3">{t('sync.rescan.period')}</span>
      <SheetOption
        title={current ? termName(t, current) : termKind !== 'none' ? t(`term.${termKind}`) : t('sync.rescan.term')}
        sub={t('sync.term.current')}
        selected={period === 'term'}
        onSelect={() => setPeriod('term')}
      />
      {[...finished.values()].map((x) => (
        <SheetOption
          key={x.index}
          title={termName(t, x)}
          sub={termStateText(t, x)}
          selected={period === x.index}
          onSelect={() => setPeriod(x.index)}
        />
      ))}
      <SheetOption title={t('sync.rescan.year')} selected={period === 'year'} onSelect={() => setPeriod('year')} />
      {weeks > 0 && (
        <span className="pt-1 text-small font-semibold">
          {t('sync.rescan.estimate', {
            weeks: t('sync.weeks', { count: weeks }),
            runs: t('sync.runs', { count: runs }),
          })}
        </span>
      )}
      <span className="text-small text-ink3">{t('sync.rescan.cost')}</span>
      <Button type="button" onClick={() => void go()}>
        {t('sync.rescan.go')}
      </Button>
    </BottomSheet>
  );
}
