import { useNavigate } from 'react-router';
import type { AlertRule } from '../../api/queries';
import { useMe, useNotifySettings, useNotifySettingsChange } from '../../api/queries';
import { Frame } from '../../app/Frame';
import { Button } from '../../components/Field';
import { BackIcon } from '../../components/icons';
import { MenuCard } from '../../components/MenuRow';
import { Note, SectionHeader } from '../../components/Section';
import { Switch } from '../../components/Switch';
import { useScale } from '../../hooks/useStudent';
import { intlLocale, useT } from '../../i18n';
import { clockTime, ruleSub, ruleTitle, SENT_EVENTS } from '../../lib/alert-rule';

// Notification settings (notify.settings.title; docs/design.md 11, the prototype's renderNotifications): the person's
// rules, each with a switch and opening its editor (RuleEditScreen), how many are on, "Add a rule", and quiet hours.
// Only the rules of events the app sends today are listed; push and Telegram channels come with them (M9). Reached
// from More and from the inbox.

function RuleRow({ rule, child }: { rule: AlertRule; child: string | null }) {
  const t = useT();
  const navigate = useNavigate();
  const scale = useScale(rule.studentId);
  const { rule: change } = useNotifySettingsChange();
  const locale = intlLocale();
  const title = ruleTitle(t, rule, scale, locale);
  return (
    <div className="flex min-h-14 items-center gap-3 border-t border-line py-2 first:border-t-0">
      <button
        type="button"
        onClick={() => navigate(`/more/notifications/${rule.id}`)}
        className="flex min-w-0 flex-1 flex-col text-left"
      >
        <b className={`text-[14px] ${rule.enabled ? '' : 'text-ink3'}`}>{title}</b>
        <span className="text-[12.5px] text-ink3">{ruleSub(t, rule, child, locale)}</span>
      </button>
      <Switch checked={rule.enabled} onChange={(on) => change.mutate({ id: rule.id, enabled: on })} label={title} />
    </div>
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
