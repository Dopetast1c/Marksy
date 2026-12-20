import { addDays } from '../marks/dates';
import type { ISODate } from '../model/schemas';
import type { TagField } from './presets';

// Where a family's tags land in a child's timetable (docs/design.md 6.3). Pure: the server feeds it the tags and the
// lessons it stores and writes what comes back into lesson_tag_hits.
// - The diary's lesson type, or a keyword in the topic, puts the tag on that lesson.
// - A keyword in the homework puts it on the lesson the homework is for: the provider's due date when it knows one;
//   else the lesson itself where homework is shown on the lesson it is due at (manifest homeworkSemantics
//   due-at-lesson); else the next lesson of the same subject that takes place. A lesson that will not take place is
//   skipped either way. Homework set more than MAX_HOMEWORK_DAYS before that lesson does not count.
// - One hit per tag and lesson: the lesson type first, then the topic, then the homework.
// Keywords are stems found anywhere in the text, case-insensitive, Cyrillic yo as ye and every apostrophe as one.

export interface MatchTag {
  id: string;
  keywords: readonly string[];
  fields: readonly TagField[];
  lessonTypes: readonly string[] | null;
  /** subject names the tag is limited to; empty: every subject */
  subjectNames: readonly string[];
  /** students the tag is for; null: every student */
  studentIds: readonly string[] | null;
  enabled: boolean;
}

export interface MatchLesson {
  id: string;
  /** YYYY-MM-DD */
  date: string;
  /** the lesson's number in the day, for the order within a day */
  number: number | null;
  startTime: string | null;
  /** what tells one subject from another (the stored subject id) */
  subjectKey: string;
  subjectName: string;
  topic: string | null;
  homework: string | null;
  /** the provider's own due date of the homework, when it knows one */
  homeworkDueDate: string | null;
  lessonType: string | null;
  /** false for a lesson that will not take place (the family's "lesson won't take place", or removed) */
  takesPlace: boolean;
}

export type HomeworkSemantics = 'assigned-at-lesson' | 'due-at-lesson';

export interface TagHitDraft {
  tagId: string;
  dueLessonId: string;
  dueDate: string;
  /** the lesson the homework was set at; null when the hit is on the lesson itself */
  sourceLessonId: string | null;
  field: 'topic' | 'homework' | 'type';
  /** the diary's words that matched, as written, at most SNIPPET_MAX characters */
  snippet: string | null;
}

export const SNIPPET_MAX = 70;

/** Text as compared: lower case, Cyrillic yo as ye, every apostrophe as ' */
export const foldText = (s: string) =>
  s
    .toLocaleLowerCase()
    .replace(/\u0451/g, '\u0435')
    .replace(/[\u2019\u02bc`\u00b4]/g, "'");

/** Does the text hold one of the stems */
export function containsKeyword(text: string | null, keywords: readonly string[]): boolean {
  if (!text) return false;
  const folded = foldText(text);
  return keywords.some((k) => {
    const stem = foldText(k.trim());
    return stem.length > 0 && folded.includes(stem);
  });
}

/** The diary's text as quoted: spaces collapsed, cut at SNIPPET_MAX characters */
export function snippetOf(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > SNIPPET_MAX ? `${flat.slice(0, SNIPPET_MAX - 1).trimEnd()}…` : flat;
}

const order = (a: MatchLesson, b: MatchLesson) =>
  a.date.localeCompare(b.date) ||
  (a.number ?? 99) - (b.number ?? 99) ||
  (a.startTime ?? '').localeCompare(b.startTime ?? '') ||
  a.id.localeCompare(b.id);

const FIELD_RANK = { type: 0, topic: 1, homework: 2 } as const;

/**
 * Homework counts for a lesson at most this many days after it was set. A property of the hit, not of how many lessons
 * the caller read: the stored hits and the tags of marks (matched over a whole period) agree on every lesson, as long
 * as the caller reads at least this many days before the first due date it keeps.
 */
export const MAX_HOMEWORK_DAYS = 35;

/** Every hit of the tags in one child's lessons */
export function matchTags(
  tags: readonly MatchTag[],
  lessons: readonly MatchLesson[],
  studentId: string,
  semantics: HomeworkSemantics,
): TagHitDraft[] {
  const sorted = [...lessons].sort(order);
  const bySubject = new Map<string, MatchLesson[]>();
  for (const l of sorted) bySubject.set(l.subjectKey, [...(bySubject.get(l.subjectKey) ?? []), l]);

  /** the lesson homework set at `l` is for, or null when the timetable does not reach it */
  const dueOf = (l: MatchLesson): MatchLesson | null => {
    const same = bySubject.get(l.subjectKey) ?? [];
    const due = l.homeworkDueDate;
    if (due) return same.find((x) => x.date >= due && x.takesPlace) ?? null;
    const at = same.indexOf(l);
    const from = semantics === 'due-at-lesson' ? at : at + 1;
    return same.slice(from).find((x) => x.takesPlace) ?? null;
  };

  const hits = new Map<string, TagHitDraft>();
  const add = (hit: TagHitDraft) => {
    const key = `${hit.tagId}|${hit.dueLessonId}`;
    const was = hits.get(key);
    if (!was || FIELD_RANK[hit.field] < FIELD_RANK[was.field]) hits.set(key, hit);
  };

  for (const tag of tags) {
    if (!tag.enabled) continue;
    if (tag.studentIds && !tag.studentIds.includes(studentId)) continue;
    const subjects = tag.subjectNames.map((s) => foldText(s.trim()));
    for (const l of sorted) {
      if (subjects.length && !subjects.includes(foldText(l.subjectName.trim()))) continue;
      if (l.takesPlace && l.lessonType && tag.lessonTypes?.includes(l.lessonType))
        add({ tagId: tag.id, dueLessonId: l.id, dueDate: l.date, sourceLessonId: null, field: 'type', snippet: null });
      if (l.takesPlace && tag.fields.includes('topic') && containsKeyword(l.topic, tag.keywords))
        add({
          tagId: tag.id,
          dueLessonId: l.id,
          dueDate: l.date,
          sourceLessonId: null,
          field: 'topic',
          snippet: snippetOf(l.topic!),
        });
      if (tag.fields.includes('homework') && containsKeyword(l.homework, tag.keywords)) {
        const due = dueOf(l);
        if (due && due.date <= addDays(l.date as ISODate, MAX_HOMEWORK_DAYS))
          add({
            tagId: tag.id,
            dueLessonId: due.id,
            dueDate: due.date,
            sourceLessonId: due.id === l.id ? null : l.id,
            field: 'homework',
            snippet: snippetOf(l.homework!),
          });
      }
    }
  }
  return [...hits.values()].sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.tagId.localeCompare(b.tagId));
}
