import { shortDate } from '@marksy/core';
import { useNavigate, useParams } from 'react-router';
import { useHome, useMe } from '../../api/queries';
import { Body, Frame } from '../../app/Frame';
import { EmptyState } from '../../components/EmptyState';
import { EventRow } from '../../components/EventRow';
import { MarkChip } from '../../components/MarkChip';
import { NowCard } from '../../components/NowCard';
import { ScreenHeader } from '../../components/ScreenHeader';
import { ListCard, MoreButton, Row, SectionHeader, Stripe } from '../../components/Section';
import { LessonTiles } from '../../components/StatBlock';
import { SyncFooter } from '../../components/SyncFooter';
import { useCapabilities, useScale, useSchoolTz } from '../../hooks/useStudent';
import { useSimpleMode } from '../../hooks/useSimpleMode';
import { dateStyle, useT } from '../../i18n';
import { subjectStyle } from '../../lib/subject-color';
import { todayIn } from '../../lib/time';
import { StudyTodayCard } from '../study/StudyCards';
import { FinalsCard, MonthCard, TermCard } from './HomeCards';
import { HomeSimple } from './HomeSimple';
import { NearGoals } from './NearGoals';
import { NextDay } from './NextDay';

// Home (tabs.home; docs/design.md 5.2, ux-principles D52, D68, which replaced D30 and D31): how things are now, with no period of its
// own. The "Now" card (nowCard.*) during the school day; the term card (the term against the term before, the last
// month against the one before); the last school day's marks; Attention over its own last seven days and what is
// ahead; the finals card (forecast, then as posted, and in the last term the annual marks); "What changed this month";
// the next school day. Each list shows five rows at most and ends with the button to the screen that owns it. Nothing
// here reads or changes the period of the mark screens. A class without marks (D49) keeps its tiles, for this week.
// "Study today" (home.study.title, M7) comes after today's marks, where the diary has lessons.

const FIVE = 5;

export function HomeScreen() {
  const { studentId = '' } = useParams();
  // simple mode (5.7) has a Home of its own
  return useSimpleMode() ? <HomeSimple studentId={studentId} /> : <HomeFull studentId={studentId} />;
}

function HomeFull({ studentId }: { studentId: string }) {
  const t = useT();
  const navigate = useNavigate();
  const scale = useScale(studentId);
  const caps = useCapabilities(studentId);
  const tz = useSchoolTz(studentId);
  const home = useHome(studentId);
  const h = home.data;
  const ds = dateStyle();
  const student = useMe().data?.family?.role === 'student';

  let body: React.ReactNode;
  if (!h) body = <EmptyState title={home.isError ? t('app.error') : t('app.loading')} />;
  else {
    const last = h.lastDay;
    const lastRows = last ? [...last.marks].reverse().slice(0, FIVE) : [];
    const lastIsToday = last?.date === todayIn(tz);
    body = (
      <>
        {scale
          ? h.term && <TermCard scale={scale} term={h.term} />
          : h.lessonTiles && <LessonTiles tiles={h.lessonTiles} />}

        {scale && last && (
          <>
            <SectionHeader
              title={lastIsToday ? t('home.marksToday') : t('home.lastMarks')}
              note={[
                last.marks.length > FIVE ? t('home.fiveOf', { count: last.marks.length }) : null,
                shortDate(last.date, ds, { weekday: true }),
              ]
                .filter(Boolean)
                .join(' · ')}
            />
            <ListCard>
              {lastRows.map((m) => (
                <Row
                  key={m.mark.id}
                  stripe={<Stripe subject={subjectStyle(m.subject.name, m.subject.color)} />}
                  lead={<MarkChip mark={m.mark} />}
                  title={m.subject.name}
                  sub={[m.workType ? t(`workType.${m.workType}`) : null, m.comment].filter(Boolean).join(' · ') || null}
                  subIsData
                  onClick={() => navigate(`/s/${studentId}/subjects/${m.subject.id}`)}
                />
              ))}
            </ListCard>
            <MoreButton onClick={() => navigate(`/s/${studentId}/marks`)}>{t('home.toMarks')}</MoreButton>
          </>
        )}

        {caps?.lessons && <StudyTodayCard studentId={studentId} />}

        <SectionHeader
          title={t('screen.events')}
          note={
            h.attentionTotal > FIVE
              ? t('home.fiveOf', { count: h.attentionTotal })
              : h.attentionTotal
                ? t('events.count', { count: h.attentionTotal })
                : ''
          }
        />
        <ListCard>
          {h.attention.length ? (
            h.attention.map((e, i) => (
              <EventRow
                key={`${e.kind}-${e.date}-${i}`}
                studentId={studentId}
                event={e}
                termWord={t(`term.${h.term?.term?.kind ?? 'other'}`)}
                window="month"
              />
            ))
          ) : (
            <EmptyState title={t('events.calm')} />
          )}
        </ListCard>
        {h.attentionTotal > 0 && (
          <MoreButton onClick={() => navigate(`/s/${studentId}/events`)}>
            {t('home.showAll', { count: h.attentionTotal })}
          </MoreButton>
        )}

        {scale && h.finals && <FinalsCard studentId={studentId} scale={scale} finals={h.finals} />}
        {h.month && <MonthCard studentId={studentId} month={h.month} />}

        {student && scale && h.nearGoals && <NearGoals studentId={studentId} rows={h.nearGoals} scale={scale} />}

        {h.nextDay && caps?.lessons && caps.futureTimetable && (
          <NextDay studentId={studentId} day={h.nextDay} tz={tz} />
        )}
        <SyncFooter studentId={studentId} />
      </>
    );
  }

  return (
    <Frame studentId={studentId}>
      <ScreenHeader title={t('screen.home')} studentId={studentId} />
      <Body>
        {h?.now && <NowCard studentId={studentId} now={h.now} tz={tz} />}
        <div className={`flex flex-col gap-3.5 transition-opacity ${home.isPlaceholderData ? 'opacity-50' : ''}`}>
          {body}
        </div>
      </Body>
    </Frame>
  );
}
