import { inSentence } from '@marksy/i18n';
import { useChildTags } from '../api/queries';
import { useSimpleMode } from '../hooks/useSimpleMode';
import { useCapabilities } from '../hooks/useStudent';
import { intlLocale } from '../i18n';
import { markFilterQuery, useMarkFilter } from '../state/store';

// The mark filter (docs/design.md 5.0, 5.3, D27, D56, D66): one piece of state for Marks, Subjects and the subject
// screen, set in the period bar's sheet (ContextBar, PeriodSheet): tags, any of them or all at once (filter.tags.any /
// .all), marks whose lesson carries them; "Only the teacher's comments" (filter.commentsOnly) where the diary has the
// teacher's comments without a mark. No work-type, threshold or absence filters. Simple mode (5.7) has no filter at
// all: the marks are all of them.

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
 * The filter as it applies to this child: comments (filter.commentsOnly) only where the diary has them, and only the
 * ticked tags this child's lessons show (the state is shared by the children, D27, and must not leave a child with an
 * empty list and nothing in the sheet to undo it)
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
