import { daysBetween } from '@marksy/core';
import type { TFunction } from 'i18next';
import { useNavigate } from 'react-router';
import { api, data } from '../../api/client';
import type { Tag, TagBody, TagHit } from '../../api/queries';
import { useMe, useTagHits, useTags, useTagsChanged } from '../../api/queries';
import { Frame } from '../../app/Frame';
import { useContinueChild } from '../../app/guards';
import { Button } from '../../components/Field';
import { HintRow } from '../../components/HintRow';
import { BackIcon } from '../../components/icons';
import { TagNoteIcon } from '../../components/LessonRow';
import { MenuCard } from '../../components/MenuRow';
import { ListCard, Note, SectionHeader } from '../../components/Section';
import { Switch } from '../../components/Switch';
import { useSchoolTz } from '../../hooks/useStudent';
import { dateStyle, useT } from '../../i18n';
import { tagHitText } from '../../lib/tag-hit';
import { todayIn } from '../../lib/time';

// Tags (tags.title; docs/design.md 6.3, the prototype's renderTags): the family's tags with what each looks for, a
// switch for each one you may change, "Add a tag" (tags.add) and "In the timetable now" (tags.now), the hits of the
// next two weeks for the child this device continues with. A tag never notifies; the entry to the notification rules
// that use tags comes with them (M9). A student sees the tags that apply to them, changes only their own and adds
// tags for themselves.

/** How far ahead "In the timetable now" looks (the server's TAG_DAYS) */
export const TAG_DAYS = 14;

/** A tag being edited: every field of the body, none left to the server's defaults */
export type TagDraft = Required<TagBody>;

/** The tag as the API takes it back, from what it returned */
export const bodyOf = (tag: Tag): TagDraft => ({
  name: tag.name,
  icon: tag.icon as TagDraft['icon'],
  tone: tag.tone,
  keywords: tag.keywords,
  fields: tag.fields as TagDraft['fields'],
  lessonTypes: tag.lessonTypes as TagDraft['lessonTypes'],
  subjectNames: tag.subjectNames,
  studentIds: tag.studentIds,
  prepDays: tag.prepDays,
  enabled: tag.enabled,
});

/** "topic and homework: poem, by heart" (tags.line), with the lesson type first when it counts */
export function tagLine(t: TFunction, tag: Pick<Tag, 'fields' | 'keywords' | 'lessonTypes'>): string {
  const where =
    tag.fields.length === 2
      ? t('tags.where.both')
      : tag.fields[0] === 'homework'
        ? t('tags.where.homework')
        : t('tags.where.topic');
  const words = tag.keywords.join(', ');
  const typed = !!tag.lessonTypes?.length;
  if (!words) return typed ? t('tags.onlyType') : where;
  return typed ? t('tags.lineType', { where, words }) : t('tags.line', { where, words });
}

/** "prepare 3 days ahead · important · Literature · Anna" */
function tagMeta(t: TFunction, tag: Tag, names: Map<string, string>): string {
  return [
    tag.prepDays ? t('tags.prep', { count: tag.prepDays }) : t('tags.noPrep'),
    tag.tone === 'important' ? t('tags.important') : null,
    tag.subjectNames.length ? tag.subjectNames.join(', ') : null,
    tag.studentIds
      ? tag.studentIds
          .map((id) => names.get(id))
          .filter(Boolean)
          .join(', ')
      : t('tags.forAll'),
  ]
    .filter(Boolean)
    .join(' · ');
}

/** One hit as a row of "Worth a look" (subject.attention): "Tag · Subject", when, the words */
export function HitRow({ hit, today, title }: { hit: TagHit; today: string; title?: string }) {
  const t = useT();
  const { when, words } = tagHitText(
    t,
    {
      daysLeft: daysBetween(today, hit.date),
      date: hit.date,
      slot: hit.number,
      field: hit.field,
      snippet: hit.snippet,
      setOn: hit.sourceDate,
    },
    dateStyle(),
  );
  return (
    <div className="border-t border-line py-3 first:border-t-0">
      <HintRow
        severity={hit.tag.tone === 'important' ? 'low' : 'neutral'}
        icon={hit.tag.name ? <TagNoteIcon name={hit.tag.icon} size={15} /> : undefined}
        title={title ?? `${hit.tag.name} · ${hit.subjectName}`}
        sub={when}
        note={words}
      />
    </div>
  );
}

export function TagsScreen() {
  const t = useT();
  const navigate = useNavigate();
  const me = useMe();
  const tags = useTags();
  const changed = useTagsChanged();
  const kids = me.data?.students ?? [];
  const student = me.data?.family?.role === 'student';
  const childId = useContinueChild() ?? kids[0]?.id ?? '';
  const child = kids.find((k) => k.id === childId);
  const tz = useSchoolTz(childId);
  const hits = useTagHits(childId, TAG_DAYS);
  const names = new Map(kids.map((k) => [k.id, k.name]));
  const toggle = async (tag: Tag, on: boolean) => {
    await data(
      api.PUT('/api/tags/{tagId}', { params: { path: { tagId: tag.id } }, body: { ...bodyOf(tag), enabled: on } }),
    );
    await changed();
  };
  const today = todayIn(tz);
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
        <h1 className="text-h1">{t('tags.title')}</h1>
      </header>
      <main className="flex flex-col gap-3.5 px-5 pb-5">
        <Note>{student ? t('tags.studentNote') : t('tags.note')}</Note>
        {!tags.data ? (
          <p className="text-ink3">{tags.isError ? t('app.error') : t('app.loading')}</p>
        ) : (
          tags.data.tags.length > 0 && (
            <MenuCard>
              {tags.data.tags.map((tag) => (
                <div
                  key={tag.id}
                  className="flex min-h-14 items-center gap-3 border-t border-line py-2 first:border-t-0"
                >
                  <button
                    type="button"
                    disabled={!tag.editable}
                    onClick={() => navigate(`/more/tags/${tag.id}`)}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left disabled:cursor-default"
                  >
                    <span
                      className={`grid size-8 flex-none place-items-center rounded-[9px] ${tag.tone === 'important' ? 'bg-band-low-bg text-band-low-fg' : 'bg-accent-soft text-accent'}`}
                    >
                      <TagNoteIcon name={tag.icon} size={18} />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <b className={`text-[14px] ${tag.enabled ? '' : 'text-ink3'}`}>{tag.name}</b>
                      <span className="text-[12.5px] text-ink2">{tagLine(t, tag)}</span>
                      <span className="text-[12px] text-ink3">{tagMeta(t, tag, names)}</span>
                    </span>
                  </button>
                  {tag.editable && (
                    <Switch checked={tag.enabled} onChange={(on) => void toggle(tag, on)} label={tag.name} />
                  )}
                </div>
              ))}
            </MenuCard>
          )
        )}
        <Button ghost onClick={() => navigate('/more/tags/new')}>
          {t('tags.add')}
        </Button>
        {child && (
          <>
            <SectionHeader title={t('tags.now')} note={t('tags.nowNote', { name: child.name })} />
            <ListCard>
              {hits.data?.hits.length ? (
                hits.data.hits.map((h) => <HitRow key={`${h.tag.id}-${h.lessonId}`} hit={h} today={today} />)
              ) : (
                <p className="py-4 text-center font-bold text-ink3">
                  {hits.data ? t('tags.nowEmpty') : t('app.loading')}
                </p>
              )}
            </ListCard>
          </>
        )}
      </main>
    </Frame>
  );
}
