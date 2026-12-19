import { describe, expect, it } from 'vitest';
import { containsKeyword, MAX_HOMEWORK_DAYS, matchTags, snippetOf } from './match';
import type { MatchLesson, MatchTag } from './match';
import { hasPresets, PRESET_WORDS, presetTags } from './presets';

describe('presets', () => {
  it('every one of the twelve languages names the same five presets, each with stems', () => {
    const langs = Object.keys(PRESET_WORDS);
    expect(langs.sort()).toEqual(['be', 'de', 'en', 'es', 'fr', 'kk', 'nl', 'pl', 'pt', 'ro', 'ru', 'uk']);
    for (const lang of langs) {
      const words = PRESET_WORDS[lang]!;
      expect(Object.keys(words).sort(), lang).toEqual(['bring', 'essay', 'poem', 'project', 'test']);
      for (const w of Object.values(words)) {
        expect(w.name.trim().length, lang).toBeGreaterThan(0);
        expect(w.keywords.length, lang).toBeGreaterThan(0);
      }
    }
  });

  it('names in the interface language, stems of it and of the diary’s languages, each once', () => {
    const tags = presetTags('de', ['ru', 'be']);
    const poem = tags.find((t) => t.presetKey === 'poem')!;
    expect(poem.name).toBe(PRESET_WORDS.de!.poem.name);
    expect(poem.keywords).toEqual([
      ...PRESET_WORDS.de!.poem.keywords,
      ...PRESET_WORDS.ru!.poem.keywords,
      ...PRESET_WORDS.be!.poem.keywords,
    ]);
    // the same language twice gives its stems once
    const ru = presetTags('ru', ['ru']).find((t) => t.presetKey === 'test')!;
    expect(ru.keywords).toEqual(PRESET_WORDS.ru!.test.keywords);
  });

  it('a Russian interface carries no English stems; English stems are the English preset’s', () => {
    const ru = presetTags('ru', ['ru', 'be']);
    expect(ru.flatMap((t) => t.keywords).some((k) => /^[a-z ]+$/.test(k))).toBe(false);
    expect(presetTags('en', ['en']).find((t) => t.presetKey === 'poem')!.keywords).toContain('poem');
  });

  it('the test tag matches the lesson type test in every language; the project tag starts off', () => {
    for (const lang of Object.keys(PRESET_WORDS)) {
      const tags = presetTags(lang, []);
      expect(tags.find((t) => t.presetKey === 'test')!.lessonTypes, lang).toEqual(['test']);
      expect(tags.find((t) => t.presetKey === 'project')!.enabled, lang).toBe(false);
    }
  });

  it('a language without presets names them in English; pt-BR is pt', () => {
    expect(presetTags('xx', [])[0]!.name).toBe(PRESET_WORDS.en!.poem.name);
    expect(hasPresets('pt-BR')).toBe(true);
    expect(hasPresets('xx')).toBe(false);
  });
});

describe('keywords and snippets', () => {
  it('a stem anywhere, any case, yo as ye, any apostrophe', () => {
    expect(containsKeyword('Выучить СТИХОТВОРЕНИЕ', ['стих'])).toBe(true);
    expect(containsKeyword('Ёлка', ['елк'])).toBe(true);
    expect(containsKeyword('вивчити напам’ять', ["напам'ять"])).toBe(true);
    expect(containsKeyword('упр. 5', ['стих'])).toBe(false);
    expect(containsKeyword(null, ['стих'])).toBe(false);
    expect(containsKeyword('что угодно', ['  '])).toBe(false);
  });

  it('the diary’s words as written, spaces collapsed, cut at 70 characters', () => {
    expect(snippetOf('  К/р   №2  ')).toBe('К/р №2');
    const long = snippetOf('а'.repeat(100));
    expect(long).toHaveLength(70);
    expect(long.endsWith('…')).toBe(true);
  });
});

describe('matchTags', () => {
  const tag = (over: Partial<MatchTag> = {}): MatchTag => ({
    id: 'poem',
    keywords: ['стих'],
    fields: ['topic', 'homework'],
    lessonTypes: null,
    subjectNames: [],
    studentIds: null,
    enabled: true,
    ...over,
  });
  const lesson = (id: string, date: string, over: Partial<MatchLesson> = {}): MatchLesson => ({
    id,
    date,
    number: 1,
    startTime: null,
    subjectKey: 'lit',
    subjectName: 'Литература',
    topic: null,
    homework: null,
    homeworkDueDate: null,
    lessonType: null,
    takesPlace: true,
    ...over,
  });

  it('a topic puts the tag on that lesson', () => {
    const hits = matchTags(
      [tag()],
      [lesson('a', '2026-10-20', { topic: 'Стихи Пушкина' })],
      'kid',
      'assigned-at-lesson',
    );
    expect(hits).toEqual([
      {
        tagId: 'poem',
        dueLessonId: 'a',
        dueDate: '2026-10-20',
        sourceLessonId: null,
        field: 'topic',
        snippet: 'Стихи Пушкина',
      },
    ]);
  });

  it('homework lands on the next lesson of the subject that takes place, set at the first', () => {
    const lessons = [
      lesson('set', '2026-10-15', { homework: 'выучить стихотворение' }),
      lesson('other', '2026-10-16', { subjectKey: 'math', subjectName: 'Математика' }),
      lesson('cancelled', '2026-10-19', { takesPlace: false }),
      lesson('due', '2026-10-20'),
    ];
    const [hit] = matchTags([tag()], lessons, 'kid', 'assigned-at-lesson');
    expect(hit).toMatchObject({ dueLessonId: 'due', sourceLessonId: 'set', field: 'homework' });
  });

  it('homework due at the lesson it is shown on (due-at-lesson); the provider’s due date wins', () => {
    const at = matchTags([tag()], [lesson('x', '2026-10-15', { homework: 'стих' })], 'kid', 'due-at-lesson');
    expect(at[0]).toMatchObject({ dueLessonId: 'x', sourceLessonId: null });
    const lessons = [
      lesson('set', '2026-10-15', { homework: 'стих', homeworkDueDate: '2026-10-22' }),
      lesson('next', '2026-10-20'),
      lesson('dated', '2026-10-22'),
    ];
    expect(matchTags([tag()], lessons, 'kid', 'assigned-at-lesson')[0]).toMatchObject({
      dueLessonId: 'dated',
      sourceLessonId: 'set',
    });
  });

  it('homework counts for a lesson at most MAX_HOMEWORK_DAYS after it was set', () => {
    const lessons = (due: string) => [
      lesson('set', '2026-09-01', { homework: 'стих', homeworkDueDate: due }),
      lesson('due', due),
    ];
    expect(matchTags([tag()], lessons('2026-10-06'), 'kid', 'assigned-at-lesson')).toHaveLength(1);
    expect(matchTags([tag()], lessons('2026-10-07'), 'kid', 'assigned-at-lesson')).toEqual([]);
    expect(MAX_HOMEWORK_DAYS).toBe(35);
  });

  it('no next lesson in the timetable: no hit yet', () => {
    expect(
      matchTags([tag()], [lesson('set', '2026-10-15', { homework: 'стих' })], 'kid', 'assigned-at-lesson'),
    ).toEqual([]);
  });

  it('one hit per tag and lesson: the lesson type, then the topic, then the homework', () => {
    const test = tag({ id: 'test', keywords: ['контрольн'], lessonTypes: ['test'] });
    const lessons = [
      lesson('set', '2026-10-15', { homework: 'подготовиться к контрольной' }),
      lesson('due', '2026-10-20', { lessonType: 'test', topic: 'Контрольная работа' }),
    ];
    const hits = matchTags([test], lessons, 'kid', 'assigned-at-lesson');
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ dueLessonId: 'due', field: 'type', snippet: null });
  });

  it('a tag switched off, for another student, or for other subjects matches nothing; fields are respected', () => {
    const l = [lesson('a', '2026-10-20', { topic: 'стих' })];
    expect(matchTags([tag({ enabled: false })], l, 'kid', 'assigned-at-lesson')).toEqual([]);
    expect(matchTags([tag({ studentIds: ['sibling'] })], l, 'kid', 'assigned-at-lesson')).toEqual([]);
    expect(matchTags([tag({ studentIds: ['kid'] })], l, 'kid', 'assigned-at-lesson')).toHaveLength(1);
    expect(matchTags([tag({ subjectNames: ['Математика'] })], l, 'kid', 'assigned-at-lesson')).toEqual([]);
    expect(matchTags([tag({ subjectNames: [' литература '] })], l, 'kid', 'assigned-at-lesson')).toHaveLength(1);
    expect(matchTags([tag({ fields: ['homework'] })], l, 'kid', 'assigned-at-lesson')).toEqual([]);
  });

  it('a lesson that will not take place carries no tag of its own', () => {
    const l = [lesson('a', '2026-10-20', { topic: 'стих', lessonType: 'test', takesPlace: false })];
    expect(matchTags([tag({ lessonTypes: ['test'] })], l, 'kid', 'assigned-at-lesson')).toEqual([]);
  });
});
