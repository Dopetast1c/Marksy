import {
  addDays,
  CADENCE_PRESETS,
  estimateDay,
  getScale,
  mergeCadences,
  resolveCadence,
  weekStartOf,
} from '@marksy/core';
import type { ChildSyncSettings, SyncMode } from '@marksy/core';
import { vi } from 'vitest';

// A fake of the Marksy API for screen tests: a session flag and fictional data (D16: the demo family's names). Every
// request the app makes goes through it; an unknown route is a test failure, not a silent 404.

export interface FakeState {
  signedIn: boolean;
  calls: string[];
  /** every request with its query string */
  urls: string[];
  /** request bodies by route, last one wins */
  bodies: Record<string, unknown>;
  /** pictures uploaded by route (a child's photo), last one wins */
  uploads?: Record<string, { type: string; size: number }>;
  /** the connected diary refuses the login */
  diaryRefuses?: boolean;
  /** the version /api/health reports; this build's own by default */
  serverVersion?: string;
  /** the server does not answer (restarting for an update): /api/health fails, everything else is untouched */
  serverDown?: boolean;
  /** a diary without work and lesson types (the usual real case, api-spec 7.3): every type is null */
  noTypes?: boolean;
  /** Marks answers in two pages */
  feedPages?: boolean;
  /** Marks' summary card's answer (GET …/marks/summary), when a test needs another one than SUMMARY */
  marksSummary?: unknown;
  /** the periods name last year's last term (the first term compares with it, D69) */
  lastYearTerm?: boolean;
  /** the signed-in person's interface language; English by default */
  locale?: string;
  /** the subject screen's answer, when a test needs another one */
  subject?: unknown;
  /** the lesson menu's actions answer 409 with this code (lesson_passed, diary_has_lesson) */
  lessonRefuses?: string;
  /** /api/sync/status and /api/sync/runs, when a test needs them */
  syncStatus?: unknown;
  syncRuns?: unknown;
  /** the person's own "Tips" switch (more.guidance) */
  guidance?: boolean;
  /** Appearance: what PATCH /api/me/settings and the wallpaper routes have made of it */
  appearance?: Record<string, unknown>;
  /** who is signed in: the admin by default; a student sees only their own card */
  role?: 'admin' | 'parent' | 'student';
  /** fields laid over every child's /overview answer */
  overview?: Record<string, unknown>;
  /** fields laid over every child's /home answer */
  home?: Record<string, unknown>;
  /** the signed-in person's simple mode (5.7); the student member's in Family follows PUT …/ui-mode */
  uiMode?: 'full' | 'simple';
  /** the school's today for Timetable's days (a weekend, to see where Day opens) */
  scheduleToday?: string;
  /** a child's sync mode: the provider shows no lessons ahead (no next-week setting) */
  syncNoAhead?: boolean;
  /** a child's sync mode: PUT answers only once this settles */
  syncHold?: Promise<unknown>;
  /** a child's sync mode: PUT fails and nothing is stored */
  syncFails?: boolean;
  /** the family's tags (GET /api/tags); two presets by default */
  tags?: FakeTag[];
  /** Timetable: the facts under every upcoming lesson that has them (5.5), in place of the fixture's */
  lessonFacts?: unknown;
  /** the first child's school periods (capabilities.terms): a trimester school, or none */
  terms?: 'quarter' | 'trimester' | 'semester' | 'other' | 'none';
  /** the signed-in person's first day of the week (users.settings.weekStart, D66); PATCH /api/me/settings sets it */
  weekStart?: 'school' | 0 | 1 | 6;
  /** the diary's first day of the week ("As at school"); Monday by default */
  schoolWeekStart?: number;
  /** the running or paused study session (the timer bar); the timer's routes change it */
  study?: Record<string, unknown> | null;
  /** the inbox (GET /api/notifications), newest first; reading changes it */
  notifications?: {
    id: string;
    studentId: string | null;
    severity: string;
    title: string;
    body: string | null;
    params: Record<string, string | number> | null;
    link: string | null;
    channels: string[];
    at: string;
    readAt: string | null;
  }[];
  /** the person's notification rules (GET /api/notifications/settings); switching changes them */
  alertRules?: {
    id: string;
    studentId: string;
    presetKey: string | null;
    event: 'mark' | 'average' | 'tag' | 'homework' | 'comment' | 'changed' | 'absence' | 'summary';
    condition: Record<string, unknown>;
    subjects: string[];
    when: 'now' | 'evening' | 'weekly';
    enabled: boolean;
  }[];
  quietHours?: { on: boolean; from: string; to: string };
  /** the server's Web Push key (GET /api/push/config); none: push is not set up */
  pushKey?: string;
}

/** The week start every period is cut by: the person's own, else the school's (core's resolveWeekStart) */
const weekStartOfState = (state: FakeState) =>
  typeof state.weekStart === 'number' ? state.weekStart : (state.schoolWeekStart ?? 1);

export interface FakeTag {
  id: string;
  name: string;
  icon: string | null;
  tone: 'normal' | 'important';
  keywords: string[];
  fields: string[];
  lessonTypes: string[] | null;
  subjectNames: string[];
  studentIds: string[] | null;
  prepDays: number | null;
  enabled: boolean;
  presetKey: string | null;
  editable: boolean;
}

/** The demo family's tags: two presets, as a Russian-speaking family copies them */
export const TAGS: FakeTag[] = [
  {
    id: 'tag-poem',
    name: 'Стихотворение',
    icon: 'book',
    tone: 'normal',
    keywords: ['стих', 'наизусть'],
    fields: ['homework', 'topic'],
    lessonTypes: null,
    subjectNames: [],
    studentIds: null,
    prepDays: 4,
    enabled: true,
    presetKey: 'poem',
    editable: true,
  },
  {
    id: 'tag-test',
    name: 'Контрольная',
    icon: 'test',
    tone: 'important',
    keywords: ['контрольн', 'к/р'],
    fields: ['homework', 'topic'],
    lessonTypes: ['test'],
    subjectNames: [],
    studentIds: null,
    prepDays: 3,
    enabled: true,
    presetKey: 'test',
    editable: true,
  },
];

/** "In the timetable now" (tags.now) and "Don't forget" (home.dontForget) */
const TAG_HITS = [
  {
    tag: { id: 'tag-test', name: 'Контрольная', icon: 'test', tone: 'important', presetKey: 'test' },
    lessonId: 'l4',
    date: '2026-10-22',
    number: 4,
    startTime: '11:25',
    subjectId: 'sub-l4',
    subjectName: 'Физика',
    field: 'topic',
    snippet: 'К/р №2 по теме «Сила тока»',
    sourceDate: null,
  },
  {
    tag: { id: 'tag-poem', name: 'Стихотворение', icon: 'book', tone: 'normal', presetKey: 'poem' },
    lessonId: 'f1',
    date: '2026-10-23',
    number: 1,
    startTime: '08:30',
    subjectId: 'sub-lit',
    subjectName: 'Литература',
    field: 'homework',
    snippet: 'выучить стихотворение',
    sourceDate: '2026-10-20',
  },
];

const CARDS = [
  {
    id: 'kid-milena',
    name: 'Милена',
    classLabel: '7 «Г»',
    grade: 7,
    schoolLabel: null,
    showSchool: false,
    hasMarks: true,
    newCount: 8,
    week: { current: 'marks', previous: 'marks', average: 7.4, prevAverage: 8.2, delta: -0.8, trend: 'down' },
    absencesWeek: 3,
    nextDay: null,
    now: { state: 'lesson', slot: 3, subjectName: 'Алгебра', until: '10:40' },
    nearestTag: {
      tag: { id: 'tag-test', name: 'Контрольная', icon: 'test', tone: 'important', presetKey: 'test' },
      lessonId: 'l4',
      date: '2026-10-22',
      daysLeft: 1,
      slot: 4,
      subjectName: 'Физика',
    },
  },
  {
    id: 'kid-mark',
    name: 'Марк',
    classLabel: '1 «Д»',
    grade: 1,
    schoolLabel: null,
    showSchool: false,
    hasMarks: false,
    newCount: 0,
    week: null,
    absencesWeek: null,
    nextDay: { date: '2026-10-26', lessons: 3, homework: 2 },
    now: null,
    nearestTag: null,
  },
];

const PROVIDERS = [
  {
    id: 'demo-full',
    name: 'Школьный портал (демо)',
    country: null,
    status: 'beta',
    roles: ['parent'],
    auth: {
      kind: 'password',
      fields: [
        { key: 'login', label: { ru: 'Логин' }, type: 'text' },
        { key: 'password', label: { ru: 'Пароль' }, type: 'password' },
      ],
    },
  },
];

const scale = getScale('by-10');

export const KIDS = [
  {
    id: 'kid-milena',
    name: 'Милена',
    classLabel: '7 «Г»',
    grade: 7,
    schoolLabel: null,
    timezone: 'Europe/Minsk',
    providerId: 'demo-full',
    capabilities: {
      lessons: true,
      futureTimetable: true,
      bellSchedule: true,
      attendance: 'derived',
      terms: 'quarter',
      finalMarks: true,
      behaviour: 'separate',
    },
    gradingScale: scale,
    avatar: null,
  },
  {
    id: 'kid-mark',
    name: 'Марк',
    classLabel: '1 «Д»',
    grade: 1,
    schoolLabel: null,
    timezone: 'Europe/Minsk',
    providerId: 'demo-full',
    capabilities: {},
    gradingScale: null,
    avatar: null,
  },
];

const week = (offset: number, from: string, to: string, end = to) => ({
  kind: 'week',
  offset,
  from,
  to,
  end,
  termLabel: null,
  termKind: null,
  termIndex: null,
  count: 12 - offset * 3,
});

const chip = (id: string, raw: string, band: string | null) => ({
  id,
  values: band ? [Number(raw)] : [],
  raw,
  kind: 'SINGLE',
  band,
});
const Q1 = { id: 'q1', kind: 'quarter', index: 1, label: '1', from: '2026-09-01', to: '2026-10-31' };
const lesson = (id: string, slot: number, start: string, end: string, subjectName: string, extra: object = {}) => ({
  id,
  date: '2026-10-22',
  slot,
  start,
  end,
  subjectId: `sub-${id}`,
  subjectName,
  teacherName: null,
  room: '206',
  groupLabel: null,
  lessonType: null,
  topic: null,
  homework: null,
  homeworkDueDate: null,
  hasAttachments: false,
  cancelled: false,
  ready: null,
  ownHomework: [],
  marks: [],
  absent: false,
  teacherComment: null,
  tags: [],
  setHere: [],
  isTest: false,
  ...extra,
});
const bands = (counts: [number, number, number, number], prev: [number, number, number, number] | null) =>
  (['critical', 'low', 'good', 'top'] as const).map((band, i) => ({
    band,
    labelKey: `band.${band}`,
    from: [1, 5, 7, 9][i],
    to: [4, 6, 8, 10][i],
    count: counts[i],
    prevCount: prev ? prev[i] : null,
  }));
const PERIOD = {
  kind: 'week',
  offset: 0,
  from: '2026-10-19',
  to: '2026-10-21',
  end: '2026-10-25',
  termLabel: null,
  termKind: null,
  termIndex: null,
};

/**
 * Marks' summary card (design.md 5.3a) for this week against the last: 8.2 down to 7.4 ("worse"), 8 marks after 4, the
 * best level's share smaller and the lower ones' larger
 */
export const SUMMARY = {
  average: 7.4,
  count: 8,
  levels: { critical: 1, low: 2, good: 2, top: 3 },
  prev: { average: 8.2, count: 4, levels: { critical: 0, low: 0, good: 2, top: 2 } },
  prevPeriod: { ...PERIOD, offset: 1, from: '2026-10-12', to: '2026-10-18', end: '2026-10-18' },
  lastYear: false,
  verdict: { tone: 'worse', arrow: 'down', slight: true },
  shift: { topRole: 'top', top: 'fewer', lowRoles: ['critical', 'low'], low: 'more' },
};
const EVENTS = [
  {
    kind: 'low_mark',
    severity: 'critical',
    date: '2026-10-20',
    subject: { id: 'sub-ph', name: 'Физика' },
    facts: { mark: chip('m9', '3', 'critical'), workType: 'quiz', topic: null, comment: 'Не решены задачи 2 и 3' },
    link: { screen: 'subject', subjectId: 'sub-ph' },
    // the parent was told by push ("came in", docs/design.md 11)
    sent: { at: '2026-10-20T11:02:00Z', channels: ['push'] },
  },
  {
    kind: 'average_down',
    severity: 'low',
    date: '2026-10-21',
    subject: { id: 'sub-ph', name: 'Физика' },
    facts: { average: 4, prevAverage: 6, delta: -2, count: 2 },
    link: { screen: 'subject', subjectId: 'sub-ph' },
  },
  {
    kind: 'teacher_comment',
    severity: 'neutral',
    date: '2026-10-21',
    subject: { id: 'sub-en', name: 'Английский язык' },
    facts: { text: 'Нет домашнего задания', slot: 3 },
    link: { screen: 'schedule', lessonId: 'l3', date: '2026-10-21' },
    // only in the inbox: no push device
    sent: { at: '2026-10-21T09:40:00Z', channels: [] },
  },
  ...['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-21'].map((date, i) => ({
    kind: 'absence',
    severity: 'low',
    date,
    subject: { id: `sub-a${i}`, name: 'Беларуская мова' },
    facts: { status: 'absent', excused: null, code: null },
    link: { screen: 'schedule', lessonId: null, date },
  })),
];
export const OVERVIEW: Record<string, unknown> = {
  'kid-milena': {
    period: PERIOD,
    hasMarks: true,
    comparison: { current: 'marks', previous: 'marks', average: 7.4, prevAverage: 8.2, delta: -0.8, trend: 'down' },
    marksCount: 12,
    prevMarksCount: 15,
    bands: bands([1, 2, 6, 3], [0, 2, 8, 5]),
    distribution: Array.from({ length: 10 }, (_, i) => ({
      from: i + 1,
      to: i + 1,
      count: [0, 0, 1, 0, 1, 1, 3, 3, 2, 1][i],
    })),
    absences: 4,
    prevAbsences: 1,
    newCount: 3,
    lessonTiles: null,
    lastDay: {
      date: '2026-10-21',
      marks: [
        { subject: { id: 'sub-al', name: 'Алгебра' }, mark: chip('m1', '9', 'top'), workType: null, comment: null },
        {
          subject: { id: 'sub-ph', name: 'Физика' },
          mark: chip('m2', '3', 'critical'),
          workType: 'quiz',
          comment: 'Пересдача во вторник',
        },
      ],
    },
    movers: [],
    attention: EVENTS.slice(0, 5),
    attentionTotal: EVENTS.length,
    nextDay: {
      date: '2026-10-22',
      lessons: [
        lesson('l2', 2, '09:25', '10:10', 'Алгебра', { homework: '№ 214, 215' }),
        lesson('l4', 4, '11:25', '12:10', 'Физика', { lessonType: 'lab' }),
      ],
    },
    now: { state: 'lesson', slot: 3, subjectName: 'Беларуская мова', room: '206', until: '10:40' },
  },
  'kid-mark': {
    period: PERIOD,
    hasMarks: false,
    comparison: null,
    marksCount: 0,
    prevMarksCount: null,
    bands: [],
    distribution: [],
    absences: null,
    prevAbsences: null,
    newCount: 0,
    lessonTiles: { lessons: 15, homework: 9, prevLessons: 16, prevHomework: 7 },
    lastDay: null,
    movers: [],
    attention: [],
    attentionTotal: 0,
    nextDay: null,
    now: { state: 'done', at: '11:45', next: { date: '2026-10-26', at: '08:30' } },
  },
};
const HOME_Q1 = { kind: 'quarter', index: 1, label: 'I четверть', shortLabel: null };
const HOME_Q4_LAST = { kind: 'quarter', index: 4, label: 'IV четверть', shortLabel: null };
const levels = (critical: number, low: number, good: number, top: number) => ({ critical, low, good, top });
const none = levels(0, 0, 0, 0);
/** Home (design.md 5.2, D68) for the fake school's today, Wednesday 21 October, the last week of Quarter I */
export const HOME: Record<string, Record<string, unknown>> = {
  'kid-milena': {
    hasMarks: true,
    now: (OVERVIEW['kid-milena'] as { now: unknown }).now,
    lastDay: (OVERVIEW['kid-milena'] as { lastDay: unknown }).lastDay,
    lessonTiles: null,
    term: {
      kind: 'term',
      term: HOME_Q1,
      yearLabel: '2026/2027',
      from: '2026-09-01',
      to: '2026-10-25',
      week: 8,
      weeks: 8,
      daysLeft: 3,
      ended: false,
      finalsPosted: false,
      average: 7.6,
      count: 46,
      early: false,
      prev: { term: HOME_Q4_LAST, lastYear: true, yearLabel: '2025/2026', average: 8 },
      verdict: { tone: 'worse', arrow: 'down', slight: true },
      month: { average: 7.4, count: 20, before: 7.9, verdict: { tone: 'worse', arrow: 'down', slight: true } },
    },
    finals: {
      term: HOME_Q1,
      prev: { term: HOME_Q4_LAST, lastYear: true, yearLabel: '2025/2026' },
      card: {
        phase: 'forecast',
        count: 12,
        postedCount: 0,
        now: levels(0, 3, 6, 3),
        nowPosted: none,
        nowProjected: levels(0, 3, 6, 3),
        prev: levels(0, 2, 6, 4),
        verdict: { tone: 'worse', arrow: 'down', slight: true },
        shift: { top: -1, low: 1 },
        differs: [],
        asExpected: 0,
        hasExpected: false,
        down: [{ subject: { id: 'sub-ph', name: 'Физика', color: null }, from: 7, when: 6, final: 6 }],
        up: [{ subject: { id: 'sub-al', name: 'Алгебра', color: 'blue' }, from: 8, when: 10, final: 9 }],
      },
      annual: null,
    },
    month: {
      down: [
        {
          subject: { id: 'sub-ph', name: 'Физика', color: null },
          average: 4,
          before: 6,
          verdict: { tone: 'worse', arrow: 'down', slight: false },
          marks: [chip('m8', '5', 'low'), chip('m9', '3', 'critical')],
        },
      ],
      up: [],
    },
    attention: EVENTS.slice(0, 5),
    attentionTotal: EVENTS.length,
    nextDay: (OVERVIEW['kid-milena'] as { nextDay: unknown }).nextDay,
    nearGoals: null,
  },
  'kid-mark': {
    hasMarks: false,
    now: (OVERVIEW['kid-mark'] as { now: unknown }).now,
    lastDay: null,
    lessonTiles: { lessons: 15, homework: 9, prevLessons: 16, prevHomework: 7 },
    term: null,
    finals: null,
    month: null,
    attention: [],
    attentionTotal: 0,
    nextDay: null,
    nearGoals: null,
  },
};
const TREND = {
  period: PERIOD,
  buckets: [
    {
      from: '2026-10-05',
      to: '2026-10-11',
      future: false,
      selected: false,
      average: 8.1,
      count: 9,
      bands: { critical: 0, low: 1, good: 5, top: 3 },
    },
    {
      from: '2026-10-12',
      to: '2026-10-18',
      future: false,
      selected: false,
      average: 8.2,
      count: 15,
      bands: { critical: 0, low: 2, good: 8, top: 5 },
    },
    {
      from: '2026-10-19',
      to: '2026-10-21',
      future: false,
      selected: true,
      average: 7.4,
      count: 12,
      bands: { critical: 1, low: 2, good: 6, top: 3 },
    },
  ],
};
const SCHOOL = {
  timezone: 'Europe/Minsk',
  year: { label: '2026/27', from: '2026-09-01', to: '2027-05-31' },
  terms: [
    { id: 'q1', kind: 'quarter', index: 1, label: '1', from: '2026-09-01', to: '2026-10-31', note: null },
    { id: 'q2', kind: 'quarter', index: 2, label: '2', from: '2026-11-09', to: '2026-12-24', note: null },
  ],
  holidays: [{ from: '2026-11-01', to: '2026-11-08', note: null, kind: 'autumn' }],
  bells: [
    {
      label: null,
      days: [1, 2, 3, 4, 5],
      periods: [
        { slot: 1, start: '08:30', end: '09:15' },
        { slot: 2, start: '09:25', end: '10:10' },
        { slot: 3, start: '10:30', end: '11:15' },
        { slot: 4, start: '11:25', end: '12:10' },
      ],
    },
  ],
};

/** The school year's terms by kind: [from, to] each */
const TERMS: Record<'quarter' | 'trimester' | 'semester' | 'other', [string, string][]> = {
  quarter: [
    ['2026-09-01', '2026-10-31'],
    ['2026-11-09', '2026-12-24'],
    ['2027-01-11', '2027-03-20'],
    ['2027-03-30', '2027-05-31'],
  ],
  trimester: [
    ['2026-09-01', '2026-11-30'],
    ['2026-12-01', '2027-02-28'],
    ['2027-03-01', '2027-05-31'],
  ],
  semester: [
    ['2026-09-01', '2026-12-24'],
    ['2027-01-11', '2027-05-31'],
  ],
  other: [
    ['2026-09-01', '2026-10-31'],
    ['2026-11-09', '2027-05-31'],
  ],
};

/**
 * GET …/periods (design.md 5.0): three weeks cut by the person's week start, September and October, the current term
 * of the school's kind (none with terms: 'none'), the year. The first child has marks: averages, terms with their
 * averages, a dot per mark of three days; the second child's year has no marks (counts lessons, no dots, no averages).
 */
function periodsFor(id: string, state: FakeState) {
  const today = '2026-10-21';
  const marks = id === 'kid-milena';
  const kind = marks && state.terms && state.terms !== 'none' ? state.terms : 'quarter';
  const withTerms = !(marks && state.terms === 'none');
  const avg = (v: number) => (marks ? v : null);
  const start = weekStartOf(today, weekStartOfState(state));
  const weeks = [0, 1, 2].map((o) => {
    const from = addDays(start, -7 * o);
    return {
      ...week(o, from, o === 0 ? today : addDays(from, 6), addDays(from, 6)),
      average: avg([7.4, 8.2, 6.9][o]!),
    };
  });
  const [termFrom, termTo] = TERMS[kind][0]!;
  return {
    today,
    weekStart: weekStartOfState(state),
    weekend: [6, 0],
    schoolYear: { from: '2026-09-01', to: '2027-05-31' },
    counts: marks ? 'marks' : 'lessons',
    kinds: withTerms ? ['week', 'month', 'term', 'year'] : ['week', 'month', 'year'],
    instances: {
      week: weeks,
      month: [
        { ...week(0, '2026-10-01', today, '2026-10-31'), kind: 'month', average: avg(7.6) },
        { ...week(1, '2026-09-01', '2026-09-30'), kind: 'month', count: 20, average: avg(7.9) },
      ],
      ...(withTerms
        ? {
            term: [
              {
                ...week(0, termFrom, today, termTo),
                kind: 'term',
                termLabel: null,
                termKind: kind,
                termIndex: 1,
                average: avg(7.6),
              },
            ],
          }
        : {}),
      year: [{ ...week(0, '2026-09-01', today, '2027-05-31'), kind: 'year', average: avg(7.7) }],
    },
    finals: marks && withTerms ? { state: 'running', term: Q1 } : null,
    lastYearTerm: withTerms && state.lastYearTerm ? { termKind: kind, termIndex: TERMS[kind].length } : null,
    terms: withTerms
      ? TERMS[kind].map(([from, to], i) => ({
          offset: -i,
          from,
          to,
          termLabel: null,
          termShort: null,
          termKind: kind,
          termIndex: i + 1,
          count: i === 0 ? 30 : 0,
          average: i === 0 ? avg(7.6) : null,
        }))
      : [],
    holidays: [{ from: '2026-11-01', to: '2026-11-08' }],
    days: marks
      ? [
          { date: '2026-10-14', bands: ['top', 'critical', 'good'] },
          { date: '2026-10-20', bands: ['low'] },
          { date: '2026-10-21', bands: ['good', 'top'] },
        ]
      : [],
  };
}

// Marks: two days; marks with and without a work type and a topic, an absence, a teacher's comment, a corrected mark,
// the first term's finals card
const subj = (id: string, name: string) => ({ id, name, color: null });
export const FEED = [
  {
    type: 'mark',
    id: 'f1',
    date: '2026-10-14',
    subject: { ...subj('sub-al', 'Алгебра'), color: 'violet' },
    mark: chip('fm1', '9', 'top'),
    workType: null,
    workTypeRaw: null,
    topic: 'Квадратные уравнения',
    comment: null,
    lessonId: null,
    tagIds: [],
    isNew: false,
  },
  {
    type: 'mark',
    id: 'f2',
    date: '2026-10-14',
    subject: subj('sub-ph', 'Физика'),
    mark: chip('fm2', '4', 'critical'),
    workType: 'test',
    workTypeRaw: 'КР',
    topic: null,
    comment: 'Не решены задачи 2 и 3',
    lessonId: null,
    tagIds: [],
    isNew: false,
  },
  {
    type: 'absence',
    id: 'f3',
    date: '2026-10-14',
    subject: subj('sub-by', 'Беларуская мова'),
    code: 'н',
    excused: null,
    lessonId: null,
  },
  {
    type: 'comment',
    id: 'f4',
    date: '2026-10-14',
    subject: subj('sub-en', 'Английский язык'),
    text: 'Нет домашнего задания',
    lessonId: null,
    slot: 3,
  },
  {
    type: 'markChanged',
    id: 'f5',
    date: '2026-10-14',
    subject: subj('sub-hi', 'История'),
    mark: chip('fm5', '7', 'good'),
    before: '6',
    seenAt: '2026-10-15T09:00:00Z',
  },
  {
    type: 'finals',
    id: 'finals-q1',
    date: '2026-10-13',
    term: Q1,
    marks: [{ subject: subj('sub-al', 'Алгебра'), mark: chip('fq1', '8', 'good') }],
    differ: 1,
  },
  {
    type: 'mark',
    id: 'f6',
    date: '2026-10-13',
    subject: subj('sub-ge', 'Геометрия'),
    mark: chip('fm6', '6', 'low'),
    workType: null,
    workTypeRaw: null,
    topic: null,
    comment: null,
    lessonId: null,
    tagIds: [],
    isNew: false,
  },
];

const cell = (kind: 'final' | 'running' | 'none', value: number | null) => ({
  kind,
  raw: kind === 'final' ? String(value) : null,
  value,
  postedOn: kind === 'final' ? '2026-10-31' : null,
  source: kind === 'final' ? 'api' : null,
  forecast: null,
  projected: false,
});
export const TERM_FINALS = {
  state: { state: 'running', term: Q1 },
  year: { id: 'y1', label: '2026-2027' },
  terms: [Q1, { ...Q1, id: 'q2', index: 2, from: '2026-11-09', to: '2026-12-24' }],
  lastYear: { id: 'y0', label: '2025-2026' },
  rows: [
    {
      subject: subj('sub-al', 'Алгебра'),
      lastYear: { raw: '7', value: 7 },
      terms: [
        { termId: 'q1', ...cell('final', 8) },
        { termId: 'q2', ...cell('none', null) },
      ],
      year: cell('running', 8),
    },
    {
      subject: subj('sub-ge', 'Геометрия'),
      lastYear: null,
      terms: [
        // the running quarter: the final its average rounds to, as a forecast (6.2)
        { termId: 'q1', ...cell('running', 6.4), forecast: 6, projected: true },
        { termId: 'q2', ...cell('none', null) },
      ],
      year: { ...cell('running', 6), projected: true },
    },
  ],
};
export const YEAR_FINALS = {
  years: [
    { id: 'y0', label: '2025-2026', current: false, source: 'manual', startYear: 2025 },
    { id: 'y1', label: '2026-2027', current: true, source: 'api', startYear: 2026 },
  ],
  rows: [
    {
      subjectName: 'Алгебра',
      subjectId: 'sub-al',
      isNew: false,
      cells: [
        { yearId: 'y0', ...cell('final', 7), source: 'manual' },
        { yearId: 'y1', ...cell('running', 8) },
      ],
      trend: 'up',
    },
    {
      subjectName: 'Природоведение',
      subjectId: null,
      isNew: false,
      cells: [
        { yearId: 'y0', ...cell('final', 9), source: 'manual' },
        { yearId: 'y1', ...cell('none', null) },
      ],
      trend: null,
    },
    {
      subjectName: 'Геометрия',
      subjectId: 'sub-ge',
      isNew: true,
      cells: [
        { yearId: 'y0', ...cell('none', null) },
        { yearId: 'y1', ...cell('none', null) },
      ],
      trend: null,
    },
  ],
};

// Subjects and Subject
const info = (id: string, name: string, extra: object = {}) => ({
  id,
  name,
  shortName: null,
  teacherName: null,
  groupLabel: null,
  level: null,
  levelLabel: null,
  lessonsPerWeek: null,
  color: null,
  ...extra,
});
const cmp = (average: number | null, prevAverage: number | null, trend: string | null, delta: number | null) => ({
  current: average == null ? 'empty' : 'marks',
  previous: prevAverage == null ? 'empty' : 'marks',
  average,
  prevAverage,
  delta,
  trend,
});
export const SUBJECTS = {
  'kid-milena': [
    {
      subject: info('sub-al', 'Алгебра', { color: 'blue' }),
      comparison: cmp(7.5, 8.5, 'down', -1),
      count: 2,
      last: [chip('s1', '7', 'good'), chip('s2', '8', 'good')],
      absences: 0,
      comments: 2,
      final: null,
      lessons: null,
    },
    {
      subject: info('sub-en', 'Английский язык', { level: 'advanced' }),
      comparison: cmp(null, 9, null, null),
      count: 0,
      last: [],
      absences: 0,
      final: null,
      lessons: null,
    },
  ],
  'kid-mark': [
    {
      subject: info('sub-ma', 'Математика'),
      comparison: null,
      count: 0,
      last: [],
      absences: null,
      final: null,
      lessons: { count: 5, homework: 3, next: { date: '2026-10-28', slot: 2, homework: 'с. 14, № 3', lessonId: 'l9' } },
    },
  ],
};
export const SUBJECT = {
  subject: info('sub-al', 'Алгебра', { color: 'blue', teacherName: 'Учитель Алгебры', lessonsPerWeek: 3 }),
  period: PERIOD,
  settings: { goal: 8, goalAvailable: true },
  attention: {
    goal: {
      target: 8,
      state: 'short',
      term: Q1,
      average: 7.1,
      projected: 7,
      need: 7.5,
      plan: [
        { value: 10, count: 1 },
        { value: 9, count: 2 },
      ],
      keep: null,
      final: null,
    },
    hints: [
      {
        rule: 'lowMark',
        severity: 'critical',
        fact: { key: 'guidance.lowMark.fact', params: { raw: '3', workType: null, date: '2026-10-13' } },
        advice: { key: 'guidance.lowMark.advice', params: { raw: '3' } },
        date: '2026-10-13',
      },
    ],
  },
  comparison: cmp(7.5, 8.5, 'down', -1),
  count: 2,
  prevCount: 3,
  bands: bands([0, 0, 2, 0], [0, 0, 2, 1]),
  distribution: [],
  timeline: [FEED[0]],
  upcoming: [{ ...lesson('u1', 2, '08:55', '09:40', 'Алгебра'), subjectId: 'sub-al', date: '2026-10-26' }],
  lessonTiles: null,
  terms: [{ ...Q1, cell: cell('running', 7.1), average: 7.1 }],
  year: cell('none', null),
  lastYear: { label: '2025-2026', raw: null, value: null },
  week: [{ weekday: 1, slot: 2, start: '08:55', end: '09:40', room: '305', groupLabel: null }],
};

/** Timetable: today (Wed 21 Oct) is over at 19:12; tomorrow starts with the second lesson and has a window */
const noteTerm = (index: number, kind = 'quarter', shortLabel: string | null = null) => ({ kind, index, shortLabel });
/** The facts under a lesson in the second quarter: one mark of the first quarter, then two of this one (oldest first) */
const facts = (since: number) => ({
  term: noteTerm(2),
  average: 7.6,
  last: [
    { ...chip('h1', '8', 'good'), term: noteTerm(1) },
    { ...chip('h2', '6', 'low'), term: noteTerm(2) },
    { ...chip('h3', '9', 'top'), term: noteTerm(2) },
  ],
  lastDate: '2026-10-14',
  since,
});
const TEST_TAG = { id: 'tag-test', name: 'Контрольная', icon: 'test', tone: 'important', presetKey: 'test' };
const ESSAY_TAG = { id: 'tag-essay', name: 'Сочинение', icon: 'pen', tone: 'normal', presetKey: 'essay' };
export const SCHEDULE_DAYS: Record<string, ReturnType<typeof lesson>[]> = {
  '2026-10-21': [
    lesson('t1', 1, '08:30', '09:15', 'Математика', {
      date: '2026-10-21',
      marks: [{ ...chip('tm1', '9', 'top'), workType: null, comment: 'Аккуратная работа' }],
      // the essay handed in at this lesson (a passed lesson keeps its tags), and one set here for a later lesson
      tags: [{ tag: ESSAY_TAG, field: 'homework', snippet: 'Написать сочинение', setOn: null }],
      setHere: [{ tag: ESSAY_TAG, dueDate: '2026-10-23' }],
    }),
    lesson('t2', 2, '09:25', '10:10', 'Английский язык', {
      date: '2026-10-21',
      absent: true,
      teacherComment: 'Нет домашнего задания',
      notes: null,
    }),
  ],
  '2026-10-22': [
    lesson('l2', 2, '09:25', '10:10', 'Алгебра', {
      homework: '№ 214, 215',
      groupLabel: '2-я подгруппа',
      notes: {
        facts: facts(5),
        signal: { kind: 'call', lessons: 5, average: 7.6 },
        hint: null,
      },
    }),
    lesson('l4', 4, '11:25', '12:10', 'Физика', {
      lessonType: 'lab',
      isTest: true,
      tags: [{ tag: TEST_TAG, field: 'topic', snippet: 'К/р №2 по теме «Сила тока»', setOn: null }],
      notes: {
        facts: null,
        signal: null,
        hint: {
          rule: 'lessonTest',
          severity: 'low',
          fact: { key: 'guidance.lessonTest.fact', params: { termAverage: 5.5, lastMark: '3' } },
          advice: { key: 'guidance.lessonTest.advice', params: {} },
        },
      },
    }),
  ],
  '2026-10-23': [
    lesson('f1', 1, '08:30', '09:15', 'Химия', {
      date: '2026-10-23',
      notes: { facts: null, signal: null, hint: null },
    }),
  ],
};
const SCHEDULE_ATTENTION = [
  {
    tag: TEST_TAG,
    field: 'topic',
    snippet: 'К/р №2 по теме «Сила тока»',
    setOn: null,
    lessonId: 'l4',
    date: '2026-10-22',
    slot: 4,
    subject: { id: 'sub-l4', name: 'Физика', color: null },
  },
];

/**
 * Study time (design.md 5.8, 6.7) of this week: yesterday 1 h 10 min on the timer for tomorrow's algebra and ≈ 30 min
 * of physics from the ticks; today 25 min of review and a batch of three ticks in a minute. The week before: 1 h.
 */
const ALGEBRA = { id: 'sub-l2', name: 'Алгебра', color: null };
const PHYSICS = { id: 'sub-l4', name: 'Физика', color: null };
const session = (
  id: string,
  subject: typeof ALGEBRA | null,
  extra: {
    startedAt: string;
    endedAt: string;
    activeSec: number;
    lessonId?: string;
    lessonDate?: string;
    kind?: string;
    source?: string;
  },
) => ({
  type: 'session' as const,
  id,
  subject,
  lessonId: null,
  lessonDate: null,
  kind: 'review',
  source: 'timer',
  ...extra,
});
export const STUDY_DAYS = [
  {
    date: '2026-10-21',
    sec: 1500,
    items: [
      session('s3', ALGEBRA, { startedAt: '2026-10-21T14:00:00Z', endedAt: '2026-10-21T14:25:00Z', activeSec: 1500 }),
      { type: 'batch' as const, at: '2026-10-21T15:00:00Z', count: 3, spanSec: 50 },
    ],
  },
  {
    date: '2026-10-20',
    sec: 6000,
    items: [
      session('s1', ALGEBRA, {
        lessonId: 'l2',
        lessonDate: '2026-10-22',
        kind: 'homework',
        startedAt: '2026-10-20T15:00:00Z',
        endedAt: '2026-10-20T16:10:00Z',
        activeSec: 4200,
      }),
      session('s2', PHYSICS, {
        kind: 'homework',
        source: 'inferred',
        startedAt: '2026-10-20T16:10:00Z',
        endedAt: '2026-10-20T16:40:00Z',
        activeSec: 1800,
      }),
    ],
  },
];
const studyOf = (url: URL) => {
  const subject = url.searchParams.get('subject');
  const onlyTimer = url.searchParams.get('onlyTimer') === 'true';
  const today = url.searchParams.get('from') === '2026-10-21';
  const keep = (i: (typeof STUDY_DAYS)[number]['items'][number]) =>
    i.type === 'batch' ? !subject : (!onlyTimer || i.source !== 'inferred') && (!subject || i.subject?.id === subject);
  const days = STUDY_DAYS.filter((d) => !today || d.date === '2026-10-21')
    .map((d) => {
      const items = d.items.filter(keep);
      return { ...d, items, sec: items.reduce((n, i) => n + (i.type === 'session' ? i.activeSec : 0), 0) };
    })
    .filter((d) => d.items.length);
  const sessions = days.flatMap((d) => d.items).filter((i) => i.type === 'session');
  const totalSec = sessions.reduce((n, s) => n + s.activeSec, 0);
  const bySubject = [ALGEBRA, PHYSICS]
    .map((s) => {
      const of = sessions.filter((x) => x.subject?.id === s.id);
      return {
        subject: s,
        sec: of.reduce((n, x) => n + x.activeSec, 0),
        estimated: of.some((x) => x.source === 'inferred'),
      };
    })
    .filter((x) => x.sec)
    .sort((a, b) => b.sec - a.sec);
  return {
    period: PERIOD,
    totalSec,
    prevTotalSec: today ? null : subject ? 0 : 3600,
    schoolDays: today ? 1 : 3,
    prevSchoolDays: today ? null : 5,
    bySubject,
    buckets: [
      { from: '2026-10-05', to: '2026-10-11', future: false, selected: false, sec: 0 },
      { from: '2026-10-12', to: '2026-10-18', future: false, selected: false, sec: subject ? 0 : 3600 },
      { from: '2026-10-19', to: '2026-10-25', future: false, selected: true, sec: totalSec },
    ],
    days,
  };
};

/** Family of the demo: a request to join, three members (the older child has her own login), two children, one diary */
const FAMILY = {
  family: { id: 'f1', name: 'Семья', parentsCanInvite: true, guidance: true },
  role: 'admin',
  members: [
    { userId: 'u1', displayName: 'Родитель', role: 'admin', studentIds: [], uiMode: 'full' },
    { userId: 'u2', displayName: 'Бабушка', role: 'parent', studentIds: ['kid-mark'], uiMode: 'full' },
    { userId: 'u3', displayName: 'Милена', role: 'student', studentIds: ['kid-milena'], uiMode: 'full' },
  ],
  accounts: [
    {
      id: 'acc-1',
      providerId: 'demo-full',
      providerName: 'Школьный портал (демо)',
      label: 'demo-login',
      status: 'ok',
      requiresAction: null,
      studentIds: ['kid-milena', 'kid-mark'],
    },
  ],
  children: [
    {
      studentId: 'kid-milena',
      name: 'Милена',
      classLabel: '7 «Г»',
      schoolLabel: null,
      status: 'active',
      sharedWithOtherFamily: false,
      settings: { lowMark: null, dropStep: null, callAfter: null },
    },
    {
      studentId: 'kid-mark',
      name: 'Марк',
      classLabel: '1 «Д»',
      schoolLabel: null,
      status: 'active',
      sharedWithOtherFamily: true,
      settings: { lowMark: null, dropStep: null, callAfter: null },
    },
  ],
  joinRequests: [
    {
      id: 'jr-1',
      displayName: 'Папа',
      createdAt: '2026-10-20T10:00:00Z',
      diary: { providerName: 'Школьный портал (демо)', label: 'papa-login' },
    },
  ],
};

const TYPE_KEYS = new Set(['workType', 'workTypeRaw', 'lessonType']);
const untyped = (key: string, value: unknown) => (TYPE_KEYS.has(key) ? null : value);

export function fakeApi(start: Partial<FakeState> = {}) {
  const state: FakeState = { signedIn: false, calls: [], urls: [], bodies: {}, ...start };
  const error = (status: number, code: string) => json({ error: { code, message: code } }, status);
  let matchesPending = false;
  let familyGuidance = true;
  let studentUiMode: 'full' | 'simple' = 'full';
  const avatars: Record<string, unknown> = {};
  const childSync: Record<string, { mode: SyncMode | null; custom?: ChildSyncSettings['custom'] } | undefined> = {};
  const lessonState = { ready: new Set<string>(), cancelled: new Set<string>(), homework: new Map<string, string>() };
  const tags = (state.tags ?? TAGS).map((x) => ({ ...x }));
  const json = (body: unknown, status = 200) =>
    new Response(status === 204 ? null : JSON.stringify(body, state.noTypes ? untyped : undefined), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  vi.stubGlobal('fetch', async (target: Request | string, init?: RequestInit) => {
    // the API client sends a Request; an upload calls fetch(url, init) with its bytes
    const input = typeof target === 'string' ? new Request(new URL(target, 'http://localhost'), init) : target;
    const url = new URL(input.url);
    const route = `${input.method} ${url.pathname}`;
    state.calls.push(route);
    state.urls.push(route + url.search);
    if (input.method !== 'GET' && input.headers.get('content-type')?.includes('json'))
      state.bodies[route] = await input.clone().json();
    if (route === 'POST /api/auth/login') {
      const body = state.bodies[route] as { password: string };
      if (body.password !== 'correct horse battery')
        return json({ error: { code: 'wrong_login', message: 'Wrong login or password' } }, 401);
      state.signedIn = true;
      return json({ ok: true });
    }
    if (route === 'GET /api/health')
      return state.serverDown
        ? new Response('Bad Gateway', { status: 502 })
        : json({ status: 'ok', version: state.serverVersion ?? __MARKSY_VERSION__, commit: 'test' });
    if (route === 'GET /api/providers') return json(PROVIDERS);
    if (route === 'POST /api/auth/connect') {
      if (state.diaryRefuses) return error(401, 'diary_auth_failed');
      state.signedIn = true;
      matchesPending = true;
      return json({ connect: { accountId: 'acc-1', matches: [{ studentId: 'kid-shared' }] } }, 201);
    }
    if (route === 'GET /api/invites/ABC123')
      return json({
        family: 'Семья',
        role: 'parent',
        students: [{ id: 'kid-mark', name: 'Марк' }],
        expiresAt: '2026-10-26T12:00:00Z',
      });
    if (route.startsWith('GET /api/invites/')) return error(410, 'invite_gone');
    if (route === 'POST /api/invites/ABC123/accept') {
      state.signedIn = true;
      return json({ ok: true }, 201);
    }
    if (!state.signedIn) return json({ error: { code: 'unauthorized', message: 'Sign in first' } }, 401);
    if (route === 'GET /api/auth/me')
      return json({
        user: {
          id: 'u1',
          login: 'parent@example.com',
          displayName: 'Родитель',
          locale: state.locale ?? 'en',
          timezone: null,
          uiMode: state.uiMode ?? 'full',
          guidance: state.guidance ?? true,
          weekStart: state.weekStart ?? 'school',
          appearance: {
            theme: 'light',
            background: 'color',
            palette: 'sea',
            wallpaper: 'cell',
            opacity: 35,
            font: 'manrope',
            lastMarksScope: 'year',
            lastMarksOrder: 'newest',
            hasOwnWallpaper: false,
            wallpaperVersion: null,
            ...state.appearance,
          },
        },
        memberships: [{ familyId: 'f1', familyName: 'Семья', role: state.role ?? 'admin' }],
        family: { id: 'f1', name: 'Семья', role: state.role ?? 'admin' },
        students: (state.role === 'student' ? KIDS.slice(0, 1) : KIDS).map((k) => ({
          ...(state.terms && k.capabilities.terms
            ? { ...k, capabilities: { ...k.capabilities, terms: state.terms } }
            : k),
          schoolWeekStart: state.schoolWeekStart ?? 1,
        })),
      });
    if (route === 'POST /api/auth/logout') {
      state.signedIn = false;
      return json(null, 204);
    }
    if (route === 'GET /api/sync/status') return json(state.syncStatus ?? { accounts: [], students: [] });
    if (route === 'GET /api/notifications/settings') {
      if (!state.signedIn) return error(401, 'unauthorized');
      return json({
        rules: state.alertRules ?? [],
        quietHours: (state.quietHours ??= { on: true, from: '22:00', to: '07:00' }),
      });
    }
    if (route === 'GET /api/push/config') return json({ publicKey: state.pushKey ?? null });
    if (route === 'POST /api/push/subscription' || route === 'POST /api/push/subscription/remove')
      return json(null, 204);
    if (route === 'PATCH /api/notifications/quiet-hours') {
      state.quietHours = {
        ...(state.quietHours ?? { on: true, from: '22:00', to: '07:00' }),
        ...(state.bodies[route] as object),
      };
      return json(state.quietHours);
    }
    if (route === 'POST /api/notifications/rules/check') {
      // a fixed answer: a mark rule would have fired twice, a tag rule finds one lesson ahead, anything else never
      const body = state.bodies[route] as { event: string };
      return json(
        body.event === 'mark'
          ? { count: 2, lines: ['Maths 4', 'History 5'] }
          : body.event === 'tag'
            ? { count: 1, lines: ['Алгебра: Контрольная'] }
            : { count: 0, lines: [] },
      );
    }
    if (route === 'POST /api/notifications/rules') {
      const body = state.bodies[route] as {
        studentIds: string[];
        event: NonNullable<FakeState['alertRules']>[number]['event'];
        condition?: Record<string, unknown>;
        subjects?: string[];
        when?: 'now' | 'evening' | 'weekly';
      };
      const made = body.studentIds.map((studentId, i) => ({
        id: `new-${(state.alertRules?.length ?? 0) + i + 1}`,
        studentId,
        presetKey: null,
        event: body.event,
        condition: body.condition ?? {},
        subjects: body.subjects ?? [],
        when: body.when ?? 'now',
        enabled: true,
      }));
      (state.alertRules ??= []).push(...made);
      return json({ rules: made }, 201);
    }
    const ruleRoute = /^(PATCH|DELETE) \/api\/notifications\/rules\/([^/]+)$/.exec(route);
    if (ruleRoute) {
      const rule = state.alertRules?.find((r) => r.id === ruleRoute[2]);
      if (!rule) return error(404, 'not_found');
      if (ruleRoute[1] === 'DELETE') {
        state.alertRules = state.alertRules!.filter((r) => r !== rule);
        return json(null, 204);
      }
      Object.assign(rule, state.bodies[route]);
      return json(rule);
    }
    if (route.startsWith('GET /api/notifications') || route.startsWith('POST /api/notifications')) {
      if (!state.signedIn) return error(401, 'unauthorized');
      const inbox = (state.notifications ??= []);
      const unread = () => inbox.filter((n) => !n.readAt).length;
      if (route === 'GET /api/notifications') return json({ items: inbox, unread: unread(), more: false });
      if (route === 'GET /api/notifications/unread') return json({ unread: unread() });
      const now = new Date().toISOString();
      if (route === 'POST /api/notifications/read-all') {
        for (const n of inbox) n.readAt ??= now;
        return json(null, 204);
      }
      const one = /^POST \/api\/notifications\/([^/]+)\/read$/.exec(route);
      const row = one && inbox.find((n) => n.id === one[1]);
      if (!row) return error(404, 'not_found');
      row.readAt ??= now;
      return json(null, 204);
    }
    if (route === 'GET /api/sync/runs') return json(state.syncRuns ?? []);
    if (route === 'POST /api/sync/run')
      return json({ started: false, reason: 'interval', retryAt: '2026-10-21T17:12:00Z' });
    // one more login after a refusal (ux-principles D71): it starts
    if (route === 'POST /api/sync/retry') return json({ started: true });
    if (route === 'POST /api/sync/rescan')
      return json({ started: false, reason: 'interval', retryAt: '2026-10-21T17:12:00Z', weeks: 7 });
    if (route === 'GET /api/students') return json(CARDS);
    if (route === 'PUT /api/students/kid-milena/final-marks')
      return json({ yearId: 'y0', count: (state.bodies[route] as { marks: unknown[] }).marks.length });
    if (route === 'PATCH /api/me') {
      state.uiMode = (state.bodies[route] as { uiMode?: 'full' | 'simple' }).uiMode ?? state.uiMode;
      return json({});
    }
    if (route === 'PUT /api/family/members/u3/ui-mode') {
      studentUiMode = (state.bodies[route] as { uiMode: 'full' | 'simple' }).uiMode;
      return json(null, 204);
    }
    if (route === 'PATCH /api/me/settings') {
      const body = state.bodies[route] as {
        guidance?: boolean;
        appearance?: Record<string, unknown>;
        weekStart?: FakeState['weekStart'];
      };
      state.guidance = body.guidance ?? state.guidance;
      state.weekStart = body.weekStart ?? state.weekStart;
      if (body.appearance) state.appearance = { ...state.appearance, ...body.appearance };
      return json({});
    }
    if (route === 'PUT /api/me/wallpaper') {
      state.appearance = { ...state.appearance, hasOwnWallpaper: true, wallpaperVersion: 'v1' };
      return json({ hasOwnWallpaper: true });
    }
    if (route === 'DELETE /api/me/wallpaper') {
      state.appearance = { ...state.appearance, hasOwnWallpaper: false, wallpaperVersion: null, wallpaper: 'cell' };
      return json({}, 204);
    }
    if (route === 'GET /api/family')
      return json({
        ...FAMILY,
        family: { ...FAMILY.family, guidance: familyGuidance },
        members: FAMILY.members.map((m) => (m.userId === 'u3' ? { ...m, uiMode: studentUiMode } : m)),
        children: FAMILY.children.map((c) => ({ ...c, avatar: avatars[c.studentId] ?? null })),
        matches: matchesPending ? [{ accountId: 'acc-1', studentId: 'kid-shared', name: 'Марк' }] : [],
      });
    if (route === 'PATCH /api/family') {
      familyGuidance = (state.bodies[route] as { guidance?: boolean }).guidance ?? familyGuidance;
      return json({});
    }
    if (/^PATCH \/api\/family\/join-requests\//.test(route)) return json(null, 204);
    if (route === 'POST /api/family/invites')
      return json({ code: 'K7M2Q9', url: '/join/K7M2Q9', expiresAt: '2026-10-23T16:12:00Z' }, 201);
    const kidPhoto = route.match(/^PUT \/api\/students\/([^/]+)\/photo$/);
    if (kidPhoto) {
      const sent = await input.blob();
      state.uploads = { ...state.uploads, [route]: { type: input.headers.get('content-type') ?? '', size: sent.size } };
      avatars[kidPhoto[1]!] = { kind: 'photo', url: `/api/students/${kidPhoto[1]!}/photo?v=1` };
      return json({ avatar: avatars[kidPhoto[1]!] });
    }
    const kidPatch = route.match(/^PATCH \/api\/students\/([^/]+)$/);
    if (kidPatch) {
      const traits = (state.bodies[route] as { avatar: unknown }).avatar;
      avatars[kidPatch[1]!] = traits ? { kind: 'traits', traits } : null;
      return json({ avatar: avatars[kidPatch[1]!] });
    }
    // a child's sync mode (D63): kid-mark is a first-grader whom another family reads three times a day
    const kidSync = route.match(/^(GET|PUT) \/api\/family\/students\/([^/]+)\/sync$/);
    if (kidSync) {
      const [, method, id] = kidSync as [string, string, string];
      if (method === 'PUT') {
        await state.syncHold;
        if (state.syncFails) return error(500, 'internal');
        childSync[id] = state.bodies[route] as (typeof childSync)[string];
      }
      const chosen = childSync[id];
      const year = id === 'kid-mark' ? 'noMarks' : 'marks';
      const settings = resolveCadence(
        chosen?.mode ? { mode: chosen.mode, custom: chosen.custom } : undefined,
        year === 'marks',
      );
      const other = id === 'kid-mark' ? [{ ...CADENCE_PRESETS.noMarks, day: 'thrice' as const }] : [];
      const effective = mergeCadences([settings, ...other])!;
      const estimate = {
        windowMinutes: id === 'kid-mark' ? 290 : 585,
        intervalMinutes: 60,
        weekRequests: 1,
        schoolDays: 5,
        termWeeks: 9,
        readsAhead: !state.syncNoAhead,
        finalMarks: true,
      };
      return json({
        mode: chosen?.mode ?? null,
        defaultMode: year,
        settings,
        otherFamilyReadsMore: JSON.stringify(effective) !== JSON.stringify(settings),
        effectiveEstimate: estimateDay(effective, estimate),
        offered: ['day', 'previousWeek', 'nextWeek', 'termRecheck', 'finals', 'school', 'calendar'].filter(
          (k) => !(state.syncNoAhead && k === 'nextWeek'),
        ),
        estimate,
      });
    }
    if (route === 'POST /api/family/accounts/acc-1/matches/kid-shared') {
      matchesPending = false;
      return json({ outcome: 'followed' });
    }
    const periodsOf = route.match(/^GET \/api\/students\/([^/]+)\/periods$/);
    if (periodsOf) return json(periodsFor(periodsOf[1]!, state));
    const subj = route.match(/^(GET|PUT) \/api\/students\/([^/]+)\/subjects(?:\/([^/]+))?(?:\/(trend|color|goal))?$/);
    if (subj) {
      const [, method, id, sid, what] = subj;
      if (!sid) return json({ period: PERIOD, subjects: SUBJECTS[id as keyof typeof SUBJECTS] ?? [] });
      if (what === 'trend') return json({ period: PERIOD, buckets: [] });
      if (method === 'PUT' && what === 'color') return json(state.bodies[route]);
      if (method === 'PUT' && what === 'goal')
        return json({ goal: (state.bodies[route] as { termGoal: number | null }).termGoal });
      return json(state.subject ?? SUBJECT);
    }
    const summary = route.match(/^GET \/api\/students\/([^/]+)\/marks\/summary$/);
    if (summary)
      return json({
        period: PERIOD,
        summary:
          summary[1] !== 'kid-milena' || url.searchParams.get('comments') === 'only'
            ? null
            : (state.marksSummary ?? SUMMARY),
      });
    const more = route.match(/^GET \/api\/students\/([^/]+)\/(marks|finals\/quarters|finals\/years)$/);
    if (more) {
      const [, id, what] = more;
      const level = url.searchParams.get('level');
      if (what === 'marks' && level)
        return json({
          period: PERIOD,
          items: FEED.filter((i) => i.type === 'mark' && (i as { mark: { band: string | null } }).mark.band === level),
          next: null,
        });
      if (what === 'marks') {
        // with feedPages, a second page of one older mark follows the first
        // no mark's lesson carries every tag
        if (url.searchParams.get('tags') && url.searchParams.get('tagMode') === 'all')
          return json({ period: PERIOD, items: [], next: null });
        if (state.feedPages && url.searchParams.get('cursor') !== '0')
          return json({ period: PERIOD, items: [{ ...FEED[6], id: 'f-old', date: '2026-10-05' }], next: null });
        return json({ period: PERIOD, items: id === 'kid-milena' ? FEED : [], next: state.feedPages ? 100 : null });
      }
      return json(what === 'finals/quarters' ? TERM_FINALS : YEAR_FINALS);
    }
    // Timetable and the lesson menu: ticks, cancellations and own homework are kept for the next read
    if (/^GET \/api\/students\/[^/]+\/schedule\/days$/.test(route))
      return json({
        today: state.scheduleToday ?? '2026-10-21',
        weekStart: weekStartOfState(state),
        schoolDays: [1, 2, 3, 4, 5],
        weekend: [6, 0],
        // the dots of the sheet's calendar: the tags of the day's lessons, the test tag apart
        days: Object.entries(SCHEDULE_DAYS).map(([date, ls]) => ({
          date,
          lessons: ls.length,
          held: ls.length,
          tags: TAG_HITS.filter((h) => h.date === date).map((h) => (h.tag.presetKey === 'test' ? 'test' : 'tag')),
        })),
      });
    if (/^GET \/api\/students\/[^/]+\/schedule$/.test(route)) {
      const day = url.searchParams.get('day');
      const week = url.searchParams.get('week');
      const dates = day ? [day] : week === '0' ? Object.keys(SCHEDULE_DAYS) : [];
      const days = dates
        .filter((d) => SCHEDULE_DAYS[d])
        .map((date) => ({
          date,
          lessons: SCHEDULE_DAYS[date]!.map((l) => ({
            ...l,
            notes: !('notes' in l)
              ? null
              : state.lessonFacts !== undefined && (l.notes as { facts: unknown } | null)?.facts
                ? { ...(l.notes as object), facts: state.lessonFacts }
                : l.notes,
            ready: lessonState.ready.has(l.id)
              ? { at: '2026-10-21T16:12:00Z', by: { name: 'Родитель', otherFamily: false } }
              : null,
            cancelled: lessonState.cancelled.has(l.id),
            ownHomework: lessonState.homework.has(l.id)
              ? [{ id: `hw-${l.id}`, text: lessonState.homework.get(l.id)!, by: null }]
              : [],
          })),
        }));
      return json({
        from: dates[0] ?? '2026-10-19',
        to: dates.at(-1) ?? '2026-10-25',
        days,
        attention: dates.includes('2026-10-22') && !lessonState.cancelled.has('l4') ? SCHEDULE_ATTENTION : [],
      });
    }
    const act = route.match(/^(PUT|DELETE|POST) \/api\/students\/[^/]+\/lessons\/([^/]+)\/(prep|cancel|homework)$/);
    if (act) {
      const [, method, lessonId, what] = act;
      if (state.lessonRefuses) return error(409, state.lessonRefuses);
      if (what === 'prep') {
        if (method === 'PUT') lessonState.ready.add(lessonId!);
        else lessonState.ready.delete(lessonId!);
        return json({ done: method === 'PUT', doneAt: null, doneBy: null });
      }
      if (what === 'cancel') {
        if (method === 'PUT') lessonState.cancelled.add(lessonId!);
        else lessonState.cancelled.delete(lessonId!);
        return json({ cancelled: method === 'PUT', setAt: null });
      }
      const text = (state.bodies[route] as { text: string }).text;
      lessonState.homework.set(lessonId!, text);
      return json({ id: `hw-${lessonId}`, text });
    }
    const item = route.match(/^(PATCH|DELETE) \/api\/students\/[^/]+\/homework\/hw-([^/]+)$/);
    if (item) {
      const [, method, lessonId] = item;
      if (method === 'PATCH') lessonState.homework.set(lessonId!, (state.bodies[route] as { text: string }).text);
      else lessonState.homework.delete(lessonId!);
      return json(
        method === 'PATCH' ? { id: `hw-${lessonId}`, text: lessonState.homework.get(lessonId!) } : { removed: true },
      );
    }
    // Study time (6.7): the timer is kept for the next read; the period's time is fixed (STUDY_DAYS)
    const studyRoute = route.match(
      /^(GET|POST) \/api\/students\/([^/]+)\/study(?:\/(current|start|pause|resume|stop|options))?$/,
    );
    if (studyRoute) {
      const [, method, , what] = studyRoute;
      if (!what && method === 'GET') return json(studyOf(url));
      if (what === 'current') return json({ session: state.study ?? null });
      if (what === 'options') {
        const ahead = Object.entries(SCHEDULE_DAYS)
          .filter(([date]) => date >= '2026-10-22')
          .flatMap(([, ls]) =>
            ls.map((l) => ({
              ...l,
              ready: lessonState.ready.has(l.id) ? { at: '2026-10-21T16:12:00Z', by: null } : null,
            })),
          );
        return json({
          lessons: ahead,
          soon: ['l2', 'l4'],
          subjects: [
            { subject: ALGEBRA, next: '2026-10-22' },
            { subject: PHYSICS, next: '2026-10-22' },
            { subject: { id: 'sub-f1', name: 'Химия', color: null }, next: '2026-10-23' },
            { subject: { id: 'sub-x', name: 'Музыка', color: null }, next: null },
          ],
        });
      }
      if (what === 'start') {
        const body = (state.bodies[route] ?? {}) as { subjectId?: string; lessonId?: string };
        const l = Object.values(SCHEDULE_DAYS)
          .flat()
          .find((x) => x.id === body.lessonId);
        const subject = l
          ? { id: l.subjectId, name: l.subjectName, color: null }
          : body.subjectId
            ? ([ALGEBRA, PHYSICS].find((s) => s.id === body.subjectId) ?? null)
            : null;
        state.study = {
          id: 's-run',
          subject,
          lessonId: l?.id ?? null,
          lessonDate: l?.date ?? null,
          kind: l ? 'homework' : 'review',
          source: 'timer',
          startedAt: '2026-10-21T16:12:00Z',
          endedAt: null,
          activeSec: 754,
          paused: false,
          runningSince: new Date().toISOString(),
        };
        return json({ session: state.study });
      }
      if (!state.study) return error(409, 'no_session');
      if (what === 'pause' || what === 'resume') {
        state.study = {
          ...state.study,
          paused: what === 'pause',
          runningSince: what === 'pause' ? null : new Date().toISOString(),
        };
        return json({ session: state.study });
      }
      const done = { ...state.study, endedAt: '2026-10-21T16:25:00Z' };
      state.study = null;
      return json({ session: done });
    }
    // Tags (6.3): the family's list, changed in place; the hits and the live check are fixed
    if (route === 'GET /api/tags') return json({ tags });
    if (route === 'POST /api/tags') {
      const made = {
        ...(state.bodies[route] as object),
        id: `tag-${tags.length + 1}`,
        presetKey: null,
        editable: true,
      };
      tags.push(made as (typeof tags)[number]);
      return json(made, 201);
    }
    const oneTag = route.match(/^(PUT|DELETE) \/api\/tags\/([^/]+)$/);
    if (oneTag) {
      const [, method, id] = oneTag;
      const at = tags.findIndex((x) => x.id === id);
      if (at < 0) return error(404, 'not_found');
      if (method === 'DELETE') {
        tags.splice(at, 1);
        return json(null, 204);
      }
      tags[at] = { ...tags[at]!, ...(state.bodies[route] as object) };
      return json(tags[at]);
    }
    const childTags = route.match(/^GET \/api\/students\/([^/]+)\/tags$/);
    if (childTags)
      return json({
        tags: tags
          .filter((x) => x.enabled && (!x.studentIds || x.studentIds.includes(childTags[1]!)))
          .map(({ id, name, icon, tone, presetKey, prepDays }) => ({ id, name, icon, tone, presetKey, prepDays })),
      });
    // the tag sheet's counts: the period's marks by their lessons' tags; one subject has a poem only
    if (/^GET \/api\/students\/[^/]+\/tags\/marks$/.test(route))
      return json(
        url.searchParams.get('subject')
          ? { total: 3, sets: [{ tags: ['tag-poem'], count: 1 }] }
          : {
              total: 12,
              sets: [
                { tags: ['tag-test'], count: 3 },
                { tags: ['tag-poem'], count: 1 },
                { tags: ['tag-poem', 'tag-test'], count: 1 },
              ],
            },
      );
    if (/^GET \/api\/students\/[^/]+\/tag-hits$/.test(route)) return json({ hits: TAG_HITS });
    if (/^POST \/api\/students\/[^/]+\/tags\/check$/.test(route)) {
      const words = (state.bodies[route] as { keywords: string[] }).keywords;
      return json({
        hits: words.includes('стих') ? [{ ...TAG_HITS[1]!, tag: { ...TAG_HITS[1]!.tag, id: 'draft', name: '' } }] : [],
      });
    }
    const kid = route.match(/^GET \/api\/students\/([^/]+)\/(overview|home|trend|events|school)$/);
    if (kid) {
      const [, id, what] = kid;
      if (what === 'overview') return json({ nearGoals: null, ...(OVERVIEW[id!] as object), ...state.overview });
      if (what === 'home') return json({ ...HOME[id!], ...state.home });
      if (what === 'trend') return json(id === 'kid-milena' ? TREND : { period: PERIOD, buckets: [] });
      if (what === 'events')
        return json(
          id === 'kid-milena'
            ? { period: PERIOD, items: EVENTS, total: EVENTS.length }
            : { period: PERIOD, items: [], total: 0 },
        );
      return json(SCHOOL);
    }
    throw new Error(`fake API: no route ${route}`);
  });
  return state;
}
