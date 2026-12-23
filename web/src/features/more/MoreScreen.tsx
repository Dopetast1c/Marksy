import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api, data } from '../../api/client';
import type { Locale } from '../../api/client';
import { meKey, useFamily, useMe, useSyncStatus, useTags } from '../../api/queries';
import { Frame } from '../../app/Frame';
import { useContinueChild } from '../../app/guards';
import { Avatar, defaultTraits } from '../../components/Avatar';
import { ChildAvatar } from '../../components/ChildAvatar';
import { BottomSheet, SheetOption } from '../../components/BottomSheet';
import {
  BulbIcon,
  InstallIcon,
  OutIcon,
  PaletteIcon,
  SchoolIcon,
  SyncIcon,
  TagIcon,
  BellIcon,
  UsersIcon,
} from '../../components/icons';
import { forgetOfflineData, useInstall } from '../../lib/pwa';
import { pushOff } from '../../lib/push';
import { LanguagePicker } from '../../components/LanguagePicker';
import { MenuCard, MenuRow } from '../../components/MenuRow';
import { Switch } from '../../components/Switch';
import { lookSummary } from '../look/LookScreen';
import { familyLine, schoolLine, syncLine } from './summaries';
import { intlLocale, setLanguage, useT } from '../../i18n';
import { useDevice } from '../../state/store';

// More (tabs.more; docs/design.md 5.6) opens without a picked child. Order, from the most important down: who is
// signed in; what the app does for the family (Family family.title, School more.school, Tags tags.title, Sync
// sync.title; the notification settings with M9); how the app looks and behaves (Appearance look.title, Simple mode
// more.simple, Tips more.guidance, Always start with the last one pick.alwaysLast, Language lang.title, Switch family
// more.switchFamily, and Install the app app.install while the browser offers it, build-plan M8); last and apart, Sign
// out (more.signOut). While nobody is picked it starts with "No student
// chosen" (more.unpicked), which leads back to the choice (design 4).

const SYNC_TONE = { low: 'font-semibold text-band-low-fg', critical: 'font-semibold text-band-critical-fg' } as const;

export function MoreScreen() {
  const t = useT();
  const navigate = useNavigate();
  const queries = useQueryClient();
  const me = useMe();
  const alwaysLast = useDevice((s) => s.alwaysLast);
  const setAlwaysLast = useDevice((s) => s.setAlwaysLast);
  const installOffer = useInstall((s) => s.offer);
  const install = useInstall((s) => s.install);
  const [families, setFamilies] = useState(false);
  // the child this device continues with under the 12-hour rule: an old pick does not open from a tab (D7)
  const continueWith = useContinueChild();
  const user = me.data?.user;
  const family = me.data?.family ?? null;
  const kids = me.data?.students ?? [];
  const parent = family?.role !== 'student';
  const child = kids.find((k) => k.id === continueWith) ?? null;
  // the live lines of Family and Sync are the adults' (a student has neither row)
  const view = useFamily(parent).data;
  const sync = useSyncStatus();
  const tags = useTags();
  const line = syncLine(
    t,
    parent ? sync.data : undefined,
    (a) => kids.find((k) => a.studentIds.includes(k.id))?.timezone ?? kids[0]?.timezone ?? 'UTC',
  );
  // a problem in its warning colour; the times, "no diary connected" (more.sync.none) and a run in progress stay
  // neutral
  const syncSub =
    line && (line.tone === 'neutral' ? line.text : <span className={SYNC_TONE[line.tone]}>{line.text}</span>);
  // "3 on · poem, test, essay" (more.tags.sub): the tags that are on, the first three by name
  const on = (tags.data?.tags ?? []).filter((x) => x.enabled);
  const tagsSub = !tags.data
    ? undefined
    : on.length
      ? t('more.tags.sub', {
          count: on.length,
          names: on
            .slice(0, 3)
            .map((x) => x.name.toLocaleLowerCase(intlLocale()))
            .join(', '),
        })
      : t('more.tags.none');
  const signOut = async () => {
    // the data stored on this device goes first, whatever the server answers (an update restarting it, no network)
    await queries.cancelQueries();
    // push on this device stops before the session ends (the server still knows who asks)
    await pushOff().catch(() => undefined);
    await forgetOfflineData();
    await api.POST('/api/auth/logout').catch(() => null);
    queries.clear();
    navigate('/login', { replace: true });
  };
  // School (more.school) is the selected child's (5.9): shown when the provider has bells or terms, for the child or, before a pick,
  // for any child; without a pick it asks for the child first
  const hasSchool = (k: (typeof kids)[number]) => !!k.capabilities.bellSchedule || k.capabilities.terms !== 'none';
  const school = child ? hasSchool(child) : kids.some(hasSchool);
  const guidance = async (on: boolean) => {
    await data(api.PATCH('/api/me/settings', { body: { guidance: on } }));
    // advice comes and goes on every child's screen
    await queries.invalidateQueries();
  };
  // simple mode (5.7) is the student's own; a parent switches it on the child's screen in Family
  const simple = async (on: boolean) => {
    await data(api.PATCH('/api/me', { body: { uiMode: on ? 'simple' : 'full' } }));
    await queries.invalidateQueries();
  };
  const switchFamily = async (familyId: string) => {
    setFamilies(false);
    await data(api.POST('/api/auth/family', { body: { familyId } }));
    // another family: other children, tags, rules; start from the choice again
    queries.clear();
    useDevice.getState().forget();
    navigate('/', { replace: true });
  };

  return (
    <Frame studentId={continueWith}>
      <header className="px-5 pt-1.5 pb-3">
        <h1 className="text-h1">{t('screen.more')}</h1>
      </header>
      <main className="flex flex-col gap-3.5 px-5 pb-5">
        {!continueWith && kids.length > 1 && (
          <MenuCard>
            <MenuRow
              icon={<UsersIcon />}
              title={t('more.unpicked')}
              sub={t('more.unpicked.text')}
              onClick={() => navigate('/pick')}
            />
          </MenuCard>
        )}
        {user && (
          <div className="flex items-center gap-3 rounded-lg bg-surface px-3.5 py-3 shadow-card">
            {/* a student is the child: their own avatar, as on the pick card and in the student bar */}
            {!parent && kids[0] ? (
              <ChildAvatar avatar={kids[0].avatar} index={0} size={44} />
            ) : (
              <Avatar traits={{ ...defaultTraits(), age: 'adult' }} index={kids.length} size={44} />
            )}
            <span className="flex min-w-0 flex-1 flex-col">
              <b className="text-[15px]">
                {t('more.who', { name: user.displayName, role: t(`role.${family?.role ?? 'parent'}`) })}
              </b>
              <span className="text-[12.5px] text-ink3">
                {parent || !kids[0]
                  ? t('more.who.family', { family: family?.name ?? '', count: kids.length })
                  : [kids[0].classLabel, kids[0].schoolLabel].filter(Boolean).join(' · ')}
              </span>
            </span>
          </div>
        )}
        <MenuCard>
          {parent && (
            <MenuRow
              icon={<UsersIcon />}
              title={t('family.title')}
              sub={view ? familyLine(t, view) : undefined}
              onClick={() => navigate('/more/family')}
            />
          )}
          {school && (
            <MenuRow
              icon={<SchoolIcon />}
              title={t('more.school')}
              sub={schoolLine(
                t,
                (child ?? kids.find(hasSchool) ?? kids[0])?.capabilities.terms ?? 'none',
                child?.name ?? null,
              )}
              onClick={() => navigate(child ? `/s/${child.id}/school` : '/pick')}
            />
          )}
          {user && (
            <MenuRow
              icon={<BellIcon />}
              title={t('notify.settings.title')}
              sub={t('notify.settings.moreSub')}
              onClick={() => navigate('/more/notifications')}
            />
          )}
          {user && (
            <MenuRow icon={<TagIcon />} title={t('tags.title')} sub={tagsSub} onClick={() => navigate('/more/tags')} />
          )}
          {parent && (
            <MenuRow icon={<SyncIcon />} title={t('sync.title')} sub={syncSub} onClick={() => navigate('/more/sync')} />
          )}
        </MenuCard>
        <MenuCard>
          {user && (
            <MenuRow
              icon={<PaletteIcon />}
              title={t('look.title')}
              sub={lookSummary(t, user.appearance)}
              onClick={() => navigate('/more/look')}
            />
          )}
          {!parent && (
            <MenuRow
              icon={<SchoolIcon />}
              title={t('more.simple')}
              sub={t('more.simple.sub')}
              control={
                <Switch
                  checked={user?.uiMode === 'simple'}
                  onChange={(on) => void simple(on)}
                  label={t('more.simple')}
                />
              }
            />
          )}
          <MenuRow
            icon={<BulbIcon />}
            title={t('more.guidance')}
            sub={t('more.guidance.sub')}
            control={
              <Switch
                checked={user?.guidance ?? true}
                onChange={(on) => void guidance(on)}
                label={t('more.guidance')}
              />
            }
          />
          {parent && (
            <MenuRow
              icon={<UsersIcon />}
              title={t('pick.alwaysLast')}
              sub={alwaysLast ? t('more.alwaysLast.on') : t('more.alwaysLast.off')}
              control={<Switch checked={alwaysLast} onChange={setAlwaysLast} label={t('pick.alwaysLast')} />}
            />
          )}
          <LanguagePicker
            variant="row"
            onPick={async (lng) => {
              await setLanguage(lng);
              await api.PATCH('/api/me', { body: { locale: lng as Locale } });
              await queries.invalidateQueries({ queryKey: meKey });
            }}
          />
          {/* only while the browser offers to install the app: never in the installed app or a browser without it */}
          {installOffer && (
            <MenuRow
              icon={<InstallIcon />}
              title={t('app.install')}
              sub={t('app.install.sub')}
              onClick={() => void install()}
            />
          )}
          {(me.data?.memberships.length ?? 0) > 1 && (
            <MenuRow
              icon={<UsersIcon />}
              title={t('more.switchFamily')}
              sub={family?.name}
              onClick={() => setFamilies(true)}
            />
          )}
        </MenuCard>
        <MenuCard>
          <MenuRow
            icon={<OutIcon />}
            tone="quiet"
            title={t('more.signOut')}
            sub={t('more.signOut.sub')}
            onClick={() => void signOut()}
            chevron={false}
          />
        </MenuCard>
        <p className="m-0 text-center text-small text-ink3">{t('more.readOnly', { version: __MARKSY_VERSION__ })}</p>
      </main>
      <BottomSheet open={families} onClose={() => setFamilies(false)} label={t('more.switchFamily')}>
        <span className="text-label text-ink3 uppercase">{t('more.switchFamily')}</span>
        {me.data?.memberships.map((m) => (
          <SheetOption
            key={m.familyId}
            title={m.familyName}
            sub={t(`role.${m.role}`)}
            selected={m.familyId === family?.id}
            onSelect={() => void switchFamily(m.familyId)}
          />
        ))}
      </BottomSheet>
    </Frame>
  );
}
