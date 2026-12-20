import { inSentence } from '@marksy/i18n';
import { useState } from 'react';
import type { ChildTag, TagMarkCounts } from '../api/queries';
import { tagMarkCount, useChildTags, useTagMarkCounts } from '../api/queries';
import { useSimpleMode } from '../hooks/useSimpleMode';
import { useCapabilities } from '../hooks/useStudent';
import { intlLocale, useT } from '../i18n';
import { markFilterQuery, useMarkFilter, usePeriod } from '../state/store';
import { BottomSheet } from './BottomSheet';
import { Button } from './Field';
import { CheckIcon, DownIcon, TagIcon } from './icons';
import { TagNoteIcon } from './LessonRow';
import { SegmentedControl } from './SegmentedControl';

// The mark filter chips (docs/design.md 5.3, D27, D56): one component and one piece of state for Marks, Subjects and
// the subject screen. All (filter.all); Tags ▾ (filter.tags) with its sheet when the child's lessons show any tag: tick
// one or several, any of them or all at once (filter.tags.any / .all), marks whose lesson carries them; Comments
// (filter.comments) where the diary has the teacher's comments without a mark. No work-type, threshold or absence
// chips. A row left with only All says nothing and is not shown. It scrolls sideways, so a swipe on it never steps
// the period (data-hscroll). Simple mode (5.7) has no filter at all: the row is gone and the marks are all of them.

const CHIP =
  'relative flex min-h-9 flex-none items-center gap-1.5 rounded-pill bg-surface px-3 after:absolute after:inset-x-0 after:-inset-y-1 text-[13px] font-bold text-ink2 shadow-card aria-pressed:bg-accent aria-pressed:text-accent-ink';

/** On the subject screen the sheet counts that subject's marks (subjectId) */
export function MarkFilter({ studentId, subjectId }: { studentId: string; subjectId?: string }) {
  const t = useT();
  const caps = useCapabilities(studentId);
  const store = useMarkFilter();
  const f = useMarkFilterFor(studentId);
  const simple = useSimpleMode();
  const childTags = useChildTags(studentId, !simple).data?.tags ?? [];
  const [sheet, setSheet] = useState(false);
  const { kind, offset } = usePeriod();
  const counts = useTagMarkCounts(studentId, { period: kind, offset }, subjectId, sheet).data;
  const comments = !!caps?.behaviour && caps.behaviour !== 'none';
  if (simple || (!comments && !childTags.length)) return null;
  const chosen = childTags.filter((x) => f.tags.includes(x.id));
  const tagsLabel = !chosen.length
    ? t('filter.tags')
    : chosen.length === 1
      ? chosen[0]!.name
      : t('filter.tags.more', { name: chosen[0]!.name, count: chosen.length - 1 });
  const chip = (label: string, on: boolean, onClick: () => void) => (
    <button type="button" aria-pressed={on} onClick={onClick} className={CHIP}>
      {label}
    </button>
  );
  return (
    <>
      <div
        role="group"
        aria-label={t('filter.label')}
        data-hscroll
        className="-mx-1 -my-1 flex gap-2 overflow-x-auto px-1 py-1 [scrollbar-width:none]"
      >
        {chip(t('filter.all'), !f.comments && !f.tags.length, store.clear)}
        {childTags.length > 0 && (
          <button
            type="button"
            aria-pressed={chosen.length > 0}
            aria-haspopup="dialog"
            onClick={() => setSheet(true)}
            className={CHIP}
          >
            <TagIcon size={15} />
            {tagsLabel}
            <DownIcon size={14} />
          </button>
        )}
        {comments && chip(t('filter.comments'), f.comments, () => store.setComments(!f.comments))}
      </div>
      <TagSheet open={sheet} onClose={() => setSheet(false)} tags={childTags} counts={counts} />
    </>
  );
}

/**
 * Tags (filter.tags): tick one or several, each with how many marks of the period it has, how several combine; "Show
 * N marks" (filter.tags.show) counts what the list will show as you tick, and with none it is off and says why. Done
 * (filter.tags.done) until the counts come.
 */
function TagSheet({
  open,
  onClose,
  tags,
  counts,
}: {
  open: boolean;
  onClose: () => void;
  tags: ChildTag[];
  counts: TagMarkCounts | undefined;
}) {
  const t = useT();
  const f = useMarkFilter();
  // only the ticked tags this child's lessons show, as the list counts them (useMarkFilterFor)
  const ticked = f.tags.filter((id) => tags.some((x) => x.id === id));
  const n = counts ? tagMarkCount(counts, ticked, f.tagMode) : null;
  return (
    <BottomSheet open={open} onClose={onClose} label={t('filter.tags')}>
      <span className="text-label text-ink3 uppercase">{t('filter.tags.title')}</span>
      {tags.map((x) => {
        const on = f.tags.includes(x.id);
        return (
          <button
            key={x.id}
            type="button"
            aria-pressed={on}
            onClick={() => f.toggleTag(x.id)}
            className="flex min-h-12 w-full items-center gap-3 py-1.5 text-left"
          >
            <span
              className={`grid size-8 flex-none place-items-center rounded-[9px] ${x.tone === 'important' ? 'bg-band-low-bg text-band-low-fg' : 'bg-accent-soft text-accent'}`}
            >
              <TagNoteIcon name={x.icon} size={18} />
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <b>{x.name}</b>
              {counts && (
                <span className="text-small text-ink3">
                  {t('marks.count', { count: tagMarkCount(counts, [x.id], 'any') })}
                </span>
              )}
            </span>
            <span
              className={`grid size-6 place-items-center rounded-[7px] ${on ? 'bg-accent text-accent-ink' : 'border-[1.5px] border-line'}`}
            >
              {on && <CheckIcon size={16} />}
            </span>
          </button>
        );
      })}
      <div className="flex flex-col gap-1.5 pt-2">
        <span className="text-small text-ink3">{t('filter.tags.several')}</span>
        <SegmentedControl
          label={t('filter.tags.several')}
          value={f.tagMode}
          onChange={f.setTagMode}
          options={[
            { value: 'any', label: t('filter.tags.any') },
            { value: 'all', label: t('filter.tags.all') },
          ]}
        />
        <span className="text-small text-ink3">
          {f.tagMode === 'all' ? t('filter.tags.allNote') : t('filter.tags.anyNote')}
        </span>
      </div>
      <div className="flex flex-col gap-2 pt-3">
        <Button onClick={onClose} disabled={n === 0}>
          {n === null ? t('filter.tags.done') : t('filter.tags.show', { count: n })}
        </Button>
        {n === 0 && (
          <span role="status" className="text-center text-small text-ink3">
            {ticked.length ? t('filter.tags.zero') : t('filter.tags.zeroPeriod')}
          </span>
        )}
        {f.tags.length > 0 && (
          <Button
            ghost
            onClick={() => {
              f.clearTags();
              onClose();
            }}
          >
            {t('filter.tags.clear')}
          </Button>
        )}
      </div>
    </BottomSheet>
  );
}

/**
 * The ticked tags in words, for an empty state (design.md 5.3): "test or poem" with Any of them (filter.tags.any),
 * "test and poem" with All at once, in the tags' order and the interface language's list, each name as a word inside
 * a sentence (inSentence, as the tag note says it); null with no tag ticked.
 */
export function useTagWords(studentId: string): string | null {
  const f = useMarkFilterFor(studentId);
  const { tagMode } = useMarkFilter();
  const tags = useChildTags(studentId, f.tags.length > 0).data?.tags;
  if (!f.tags.length || !tags) return null;
  const names = tags.filter((x) => f.tags.includes(x.id)).map((x) => x.name);
  if (!names.length) return null;
  const locale = intlLocale();
  return new Intl.ListFormat(locale, { type: tagMode === 'all' ? 'conjunction' : 'disjunction' }).format(
    names.map((name) => inSentence(name, locale)),
  );
}

/**
 * The filter as it applies to this child: Comments (filter.comments) only where the diary has them, and only the
 * ticked tags this child's lessons show (the state is shared by the children, D27, and must not leave a child with an
 * empty list and no chip to undo it)
 */
export function useMarkFilterFor(studentId: string) {
  const caps = useCapabilities(studentId);
  const stored = useMarkFilter();
  const simple = useSimpleMode();
  const childTags = useChildTags(studentId, !simple && stored.tags.length > 0).data?.tags;
  const f = simple ? { ...stored, comments: false, tags: [] } : stored;
  const comments = f.comments && !!caps?.behaviour && caps.behaviour !== 'none';
  // until the child's tags are known, the ticked ones stand
  const tags = childTags ? f.tags.filter((id) => childTags.some((x) => x.id === id)) : f.tags;
  return {
    comments,
    tags,
    on: comments || tags.length > 0,
    query: markFilterQuery({ ...f, comments, tags }),
  };
}
