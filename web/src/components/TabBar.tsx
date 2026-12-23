import { NavLink, useLocation } from 'react-router';
import { useMe } from '../api/queries';
import { useT } from '../i18n';
import { openSubjectsTab } from '../state/store';
import { HomeTabIcon, MarksTabIcon, MoreTabIcon, ScheduleTabIcon, SubjectsTabIcon } from './icons';

// Five bottom tabs (ux-principles D1, D69): Home, Subjects, Marks, Timetable, More (tabs.*). The child stays the same
// when switching tabs; the tab bar never changes with the child (D53): Timetable stays while any child has lessons and
// is left out only when none has (a child without a timetable gets an empty state there). More needs no child.
// Subjects opens on the current term each time its tab is tapped (openSubjectsTab); Marks keeps its own period.

const TABS = [
  // Attention (screen.events) is reached from Home and belongs to its tab (the prototype's TAB_OF)
  { key: 'home', path: '', icon: HomeTabIcon, also: /^\/s\/[^/]+(\/events)?$/ },
  { key: 'subjects', path: '/subjects', icon: SubjectsTabIcon, also: null },
  // Finals (finals.screen) is reached from Marks (and Subjects) and belongs to Marks
  { key: 'marks', path: '/marks', icon: MarksTabIcon, also: /^\/s\/[^/]+\/(marks|finals)$/ },
  { key: 'schedule', path: '/schedule', icon: ScheduleTabIcon, also: null },
] as const;

export function TabBar({ studentId }: { studentId: string | null }) {
  const t = useT();
  const { pathname } = useLocation();
  const me = useMe();
  const kids = me.data?.students ?? [];
  const lessons = !kids.length || kids.some((k) => k.capabilities.lessons);
  const tabs = TABS.filter((tab) => tab.key !== 'schedule' || lessons);
  const kid = kids.find((k) => k.id === studentId);
  const look = (active: boolean) =>
    `relative flex min-w-0 flex-col items-center gap-[3px] rounded-sm py-1.5 text-[10.5px] font-bold whitespace-nowrap ${active ? 'text-accent' : 'text-ink3'}`;
  return (
    <nav
      aria-label={t('tabs.label')}
      style={{ gridTemplateColumns: `repeat(${tabs.length + 1}, minmax(0, 1fr))` }}
      className="sticky bottom-0 z-10 grid border-t border-line bg-surface px-1 pt-1.5 pb-[max(18px,env(safe-area-inset-bottom))]"
    >
      {tabs.map(({ key, path, icon: Icon, also }) => (
        <NavLink
          key={key}
          to={studentId ? `/s/${studentId}${path}` : '/pick'}
          onClick={key === 'subjects' ? () => openSubjectsTab(kid?.capabilities.terms !== 'none') : undefined}
          className={({ isActive }) => look(also ? also.test(pathname) : isActive)}
        >
          <Icon size={22} />
          {t(`tabs.${key}`)}
        </NavLink>
      ))}
      {/* School (more.school) is reached from More and belongs to its tab */}
      <NavLink to="/more" className={({ isActive }) => look(isActive || /^\/s\/[^/]+\/school$/.test(pathname))}>
        <MoreTabIcon size={22} />
        {t('tabs.more')}
      </NavLink>
    </nav>
  );
}
