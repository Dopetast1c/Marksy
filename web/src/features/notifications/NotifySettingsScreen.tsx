import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import type { AlertRule } from '../../api/queries';
import { useMe, useNotifySettings, useNotifySettingsChange, usePushConfig, useTags } from '../../api/queries';
import { Frame } from '../../app/Frame';
import { Button } from '../../components/Field';
import { BackIcon, PushIcon } from '../../components/icons';
import { MenuCard, MenuRow } from '../../components/MenuRow';
import { checkPushOwner, pushOff, pushOn, pushState } from '../../lib/push';
import type { PushState } from '../../lib/push';
import { Note, SectionHeader } from '../../components/Section';
import { Switch } from '../../components/Switch';
import { useScale } from '../../hooks/useStudent';
import { intlLocale, useT } from '../../i18n';
import { clockTime, ruleSub, ruleTitle, SENT_EVENTS } from '../../lib/alert-rule';

// Notification settings (notify.settings.title; docs/design.md 11, the prototype's renderNotifications): the person's
// rules, each with a switch and opening its editor (RuleEditScreen), how many are on, "Add a rule", and quiet hours.
// Only the rules of events the app sends today are listed. Channels: push on this device (Telegram comes later, M9).
// Reached from More and from the inbox.

function RuleRow({ rule, child }: { rule: AlertRule; child: string | null }) {
  const t = useT();
  const navigate = useNavigate();
  const scale = useScale(rule.studentId);
  const { rule: change } = useNotifySettingsChange();
  const locale = intlLocale();
  // a tag rule is titled by the family's tags it names
  const tags = useTags().data?.tags ?? [];
  const title = ruleTitle(t, rule, scale, locale, tags);
  // an average rule over a term names the child's own term (quarter, semester...)
  const terms = useMe().data?.students.find((k) => k.id === rule.studentId)?.capabilities.terms;
  return (
    <div className="flex min-h-14 items-center gap-3 border-t border-line py-2 first:border-t-0">
      <button
        type="button"
        onClick={() => navigate(`/more/notifications/${rule.id}`)}
        className="flex min-w-0 flex-1 flex-col text-left"
      >
        <b className={`text-[14px] ${rule.enabled ? '' : 'text-ink3'}`}>{title}</b>
        <span className="text-[12.5px] text-ink3">{ruleSub(t, rule, child, locale, terms)}</span>
      </button>
      <Switch checked={rule.enabled} onChange={(on) => change.mutate({ id: rule.id, enabled: on })} label={title} />
    </div>
  );
}

/**
 * Push on this phone (notify.push.title; the prototype's "Channels"): a switch while the device can take push; otherwise
 * one line says why not (install the app first, not set up on the server, blocked in the browser, no push here)
 */
function PushRow() {
  const t = useT();
  const config = usePushConfig();
  const me = useMe();
  const userId = me.data?.user.id ?? null;
  const publicKey = config.data?.publicKey ?? null;
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const state = useQuery({
    queryKey: ['push-state', publicKey, userId],
    enabled: config.isSuccess && userId !== null,
    queryFn: async () => {
      // the device's push is this person's or goes; the server learns it again for this session
      if (userId) await checkPushOwner(userId);
      return pushState(publicKey);
    },
  });
  if (!state.data)
    return (
      <MenuRow
        icon={<PushIcon />}
        title={t('notify.push.title')}
        sub={config.isError ? t('app.error') : t('app.loading')}
      />
    );
  const s: PushState = state.data;
  const toggle = async (on: boolean) => {
    setBusy(true);
    setFailed(false);
    try {
      if (on && publicKey && userId) await pushOn(publicKey, userId);
      else await pushOff();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
      await state.refetch();
    }
  };
  const sub = failed ? t('notify.push.failed') : t(`notify.push.state.${s}`);
  return (
    <MenuRow
      icon={<PushIcon />}
      title={t('notify.push.title')}
      sub={sub}
      control={
        s === 'on' || s === 'off' ? (
          <Switch
            checked={s === 'on'}
            disabled={busy}
            onChange={(on) => void toggle(on)}
            label={t('notify.push.title')}
          />
        ) : undefined
      }
    />
  );
}

export function NotifySettingsScreen() {
  const t = useT();
  const navigate = useNavigate();
  const me = useMe();
  const settings = useNotifySettings();
  const { quiet } = useNotifySettingsChange();
  const kids = me.data?.students ?? [];
  const names = new Map(kids.map((k) => [k.id, k.name]));
  const rules = (settings.data?.rules ?? []).filter((r) => (SENT_EVENTS as readonly string[]).includes(r.event));
  const q = settings.data?.quietHours;
  const locale = intlLocale();
  return (
    <Frame studentId={null}>
      <header className="flex items-center gap-2 px-5 pt-1.5 pb-3">
        <button
          type="button"
          onClick={() => ((window.history.state as { idx?: number } | null)?.idx ? navigate(-1) : navigate('/more'))}
          aria-label={t('app.back')}
          className="relative -ml-2 grid size-9 place-items-center text-ink2 after:absolute after:-inset-1"
        >
          <BackIcon size={22} />
        </button>
        <h1 className="text-h1">{t('notify.settings.title')}</h1>
      </header>
      <main className="flex flex-col gap-3.5 px-5 pb-5">
        {!settings.data ? (
          <p className="text-ink3">{settings.isError ? t('app.error') : t('app.loading')}</p>
        ) : (
          <>
            <SectionHeader title={t('notify.settings.channels')} />
            <MenuCard>
              <PushRow />
            </MenuCard>
            <SectionHeader
              title={t('notify.settings.rules')}
              note={t('notify.settings.rulesCount', {
                on: rules.filter((r) => r.enabled).length,
                total: rules.length,
              })}
            />
            {rules.length ? (
              <MenuCard>
                {rules.map((r) => (
                  <RuleRow key={r.id} rule={r} child={kids.length > 1 ? (names.get(r.studentId) ?? null) : null} />
                ))}
              </MenuCard>
            ) : (
              <p className="text-ink3">{t('notify.settings.empty')}</p>
            )}
            {kids.length > 0 && (
              <Button ghost onClick={() => navigate('/more/notifications/new')}>
                {t('notify.settings.add')}
              </Button>
            )}
            {q && (
              <>
                <SectionHeader title={t('notify.quiet.title')} />
                <MenuCard>
                  <div className="flex min-h-14 items-center gap-3 py-2">
                    <span className="flex min-w-0 flex-1 flex-col">
                      <b className="text-[14px]">
                        {t('notify.quiet.range', { from: clockTime(q.from, locale), to: clockTime(q.to, locale) })}
                      </b>
                      <span className="text-[12.5px] text-ink3">{t('notify.quiet.sub')}</span>
                    </span>
                    <Switch checked={q.on} onChange={(on) => quiet.mutate({ on })} label={t('notify.quiet.title')} />
                  </div>
                </MenuCard>
              </>
            )}
            <Note>{t('notify.settings.note')}</Note>
          </>
        )}
      </main>
    </Frame>
  );
}
