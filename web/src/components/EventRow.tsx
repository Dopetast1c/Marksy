import { useNavigate } from 'react-router';
import { useMe } from '../api/queries';
import type { ChildEvent } from '../api/queries';
import { useScale } from '../hooks/useStudent';
import { dateStyle, intlLocale, useT } from '../i18n';
import { eventText, sentText } from '../lib/events';
import type { Kind } from '../lib/period';
import { BellIcon } from './icons';
import { TagNoteIcon } from './LessonRow';
import { Row, Stripe } from './Section';

// One row of Attention (screen.events; docs/design.md 5.2a), on Home (tabs.home) and on the Attention screen alike: the
// severity stripe, the fact in two lines, and a tap to where it belongs (the subject, the day in Timetable
// (screen.schedule), School (more.school)). When the person was notified about the fact, a quiet third line says how
// and when ("came by push, 14:02", event.sent.push), joining the row with the inbox (docs/design.md 11).

export function EventRow({
  studentId,
  event,
  termWord,
  window,
}: {
  studentId: string;
  event: ChildEvent;
  termWord: string;
  /**
   * What an average row's "over the …" refers to: the period of the Attention screen, the last month on Home, which
   * has no period of its own (D68) and never reads the shared one
   */
  window: Kind;
}) {
  const t = useT();
  const navigate = useNavigate();
  const scale = useScale(studentId);
  const kind = window;
  const { title, sub } = eventText(t, event, { scale, ds: dateStyle(), kind, termWord });
  const me = useMe();
  const tz = me.data?.user.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const came = sentText(t, event.sent, tz, intlLocale());
  // a lesson with a tag (6.3) carries the tag's icon, as under the lesson
  const tag = event.kind === 'tag' ? (event.facts.tag as { icon: string | null } | undefined) : undefined;
  const go = () => {
    const l = event.link;
    if (l.screen === 'subject' && l.subjectId) navigate(`/s/${studentId}/subjects/${l.subjectId}`);
    else if (l.screen === 'schedule') navigate(`/s/${studentId}/schedule${l.date ? `?day=${l.date}` : ''}`);
    else if (l.screen === 'school') navigate(`/s/${studentId}/school?tab=year`);
    else if (l.screen === 'sync') navigate('/more/sync');
    else navigate('/more');
  };
  return (
    <Row
      stripe={<Stripe severity={event.severity} />}
      title={title}
      sub={sub}
      onClick={go}
      wrap={event.kind === 'teacher_comment'}
      {...(came && {
        extra: (
          <span className="inline-flex items-center gap-1 text-[11.5px] text-ink3">
            <BellIcon size={12} />
            {came}
          </span>
        ),
      })}
      {...(tag && {
        lead: (
          <span className="flex-none text-ink3">
            <TagNoteIcon name={tag.icon} size={16} />
          </span>
        ),
      })}
    />
  );
}
