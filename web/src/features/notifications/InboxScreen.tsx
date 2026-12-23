import { addDays, shortDate } from '@marksy/core';
import { useNavigate } from 'react-router';
import { useInbox, useInboxRead, useMe, useNotifySettings } from '../../api/queries';
import type { Notification } from '../../api/queries';
import { Body, Frame } from '../../app/Frame';
import { StudentAvatar } from '../../components/ChildAvatar';
import { EmptyState } from '../../components/EmptyState';
import { BackIcon, BellIcon, SyncIcon } from '../../components/icons';
import { MenuCard, MenuRow } from '../../components/MenuRow';
import { ListCard } from '../../components/Section';
import { SENT_EVENTS } from '../../lib/alert-rule';
import { dateStyle, intlLocale, useT } from '../../i18n';
import { byDay, inboxPath, readableParams } from '../../lib/inbox';
import { formatTime, todayIn } from '../../lib/time';
import { useDevice } from '../../state/store';

// Notifications (notify.inbox.title; docs/design.md 5.2b): what the app sent to this person, as it was sent, for 180
// days, so a push swiped away is found again. The person's own, so no child is needed: no StudentBar, no period. Days
// newest first; a row about a child starts with the child's name for a parent, carries the child's avatar (the app's
// icon for a family-wide message), the time and how it came. A tap opens what the push opened, marks it read and makes
// its child the selected one. The settings entry row joins when the rules have their screen.

export function InboxScreen() {
  const t = useT();
  const navigate = useNavigate();
  const me = useMe();
  const inbox = useInbox();
  const read = useInboxRead();
  const settings = useNotifySettings();
  const choose = useDevice((s) => s.choose);
  const tz = me.data?.user.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const locale = intlLocale();
  const kids = me.data?.students ?? [];
  const student = me.data?.family?.role === 'student';
  const pages = inbox.data?.pages ?? [];
  const rows = pages.flatMap((p) => p.items);
  const unread = pages[0]?.unread ?? 0;
  const today = todayIn(tz);
  const yesterday = addDays(today, -1);

  const open = (n: Notification) => {
    if (!n.readAt) read.one.mutate(n.id);
    if (n.studentId) choose(n.studentId);
    const path = inboxPath(n.link);
    navigate(path === '/' && n.studentId ? `/s/${n.studentId}` : path);
  };
  const rulesOn = (settings.data?.rules ?? []).filter(
    (r) => r.enabled && (SENT_EVENTS as readonly string[]).includes(r.event),
  ).length;
  const dayLabel = (day: string) =>
    day === today
      ? t('day.today')
      : day === yesterday
        ? t('day.yesterday')
        : shortDate(day, dateStyle(), { weekday: true });
  const channel = (n: Notification) => {
    const push = n.channels.includes('push');
    const tg = n.channels.includes('telegram');
    return push && tg
      ? t('notify.channel.both')
      : push
        ? t('notify.channel.push')
        : tg
          ? t('notify.channel.telegram')
          : null;
  };

  return (
    <Frame studentId={null}>
      <header className="flex items-center gap-2 px-5 pt-1.5 pb-3">
        <button
          type="button"
          onClick={() => ((window.history.state as { idx?: number } | null)?.idx ? navigate(-1) : navigate('/'))}
          aria-label={t('app.back')}
          className="relative -ml-2 grid size-9 place-items-center text-ink2 after:absolute after:-inset-1"
        >
          <BackIcon size={22} />
        </button>
        <div className="flex min-w-0 flex-col gap-px">
          <h1 className="text-h1">{t('notify.inbox.title')}</h1>
          <span className="truncate text-[12px] font-semibold text-ink3">
            {student ? t('notify.inbox.sub.student', { name: kids[0]?.name ?? '' }) : t('notify.inbox.sub.parent')}
          </span>
        </div>
      </header>
      <Body>
        <MenuCard>
          <MenuRow
            icon={<BellIcon />}
            title={t('notify.settings.title')}
            sub={settings.data ? t('notify.settings.entrySub', { count: rulesOn }) : undefined}
            onClick={() => navigate('/more/notifications')}
          />
        </MenuCard>
        {!inbox.data && <EmptyState title={inbox.isError ? t('app.error') : t('app.loading')} />}
        {inbox.data && !rows.length && (
          <EmptyState title={t('notify.inbox.empty')} text={t('notify.inbox.empty.text')} />
        )}
        {byDay(rows, tz).map((group, g) => (
          <section key={group.day} className="flex flex-col gap-2">
            <div className="flex items-baseline gap-2 px-1">
              <b className="text-[13px] font-bold text-ink">{dayLabel(group.day)}</b>
              {(group.day === today || group.day === yesterday) && (
                <span className="text-[12px] text-ink3">{shortDate(group.day, dateStyle())}</span>
              )}
              {g === 0 && unread > 0 && (
                <button
                  type="button"
                  onClick={() => read.all.mutate()}
                  className="ml-auto min-h-9 text-[13px] font-bold text-accent"
                >
                  {t('notify.inbox.readAll')}
                </button>
              )}
            </div>
            <ListCard>
              {group.rows.map((n) => {
                const kid = n.studentId ? kids.findIndex((k) => k.id === n.studentId) : -1;
                const params = readableParams(n.params, tz, locale);
                const title = t(n.title, params);
                const via = channel(n);
                return (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => open(n)}
                    className="flex min-h-14 items-start gap-3 border-b border-line py-3 text-left last:border-b-0"
                  >
                    {kid >= 0 ? (
                      <StudentAvatar studentId={n.studentId!} index={kid} size={32} />
                    ) : (
                      <span className="grid size-8 flex-none place-items-center rounded-[9px] bg-surface2 text-ink2">
                        {n.severity === 'critical' ? <SyncIcon size={16} /> : <BellIcon size={16} />}
                      </span>
                    )}
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span
                        className={`text-[14px] leading-[1.3] text-ink ${n.readAt ? 'font-semibold' : 'font-extrabold'}`}
                      >
                        {kid >= 0 && !student ? `${kids[kid]!.name} · ${title}` : title}
                      </span>
                      {n.body && (
                        <span className="line-clamp-2 text-[12.5px] leading-[1.35] text-ink2">{t(n.body, params)}</span>
                      )}
                    </span>
                    <span className="flex flex-none flex-col items-end gap-1">
                      <span className="text-[12px] text-ink3 tabular-nums">{formatTime(n.at, tz, locale)}</span>
                      {via && <span className="text-[11px] text-ink3">{via}</span>}
                      {!n.readAt && (
                        <i aria-label={t('notify.inbox.unread')} className="size-2 rounded-pill bg-accent not-italic" />
                      )}
                    </span>
                  </button>
                );
              })}
            </ListCard>
          </section>
        ))}
        {inbox.hasNextPage && (
          <button
            type="button"
            onClick={() => void inbox.fetchNextPage()}
            disabled={inbox.isFetchingNextPage}
            className="min-h-11 rounded-pill bg-surface2 px-4 text-[14px] font-bold text-ink2"
          >
            {t('notify.inbox.earlier')}
          </button>
        )}
        {rows.length > 0 && <p className="text-small text-ink3">{t('notify.inbox.note')}</p>}
      </Body>
    </Frame>
  );
}
