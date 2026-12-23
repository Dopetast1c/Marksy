import type { BandRole } from '@marksy/core';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SubjectSort } from '../state/store';
import { api, ApiFailure, data } from './client';
import type { Schemas } from './client';
import type { paths } from './schema';

// Server data through TanStack Query (docs/design.md 13): keys by student and period, so a child switch or a period
// step reads from the cache when it can. Every number on a screen comes from these answers.

export type Me = Schemas['Me'];
export type StudentSummary = Schemas['StudentSummary'];
export type Overview = paths['/api/students/{id}/overview']['get']['responses'][200]['content']['application/json'];
export type ChildEvent = Schemas['ChildEvent'];
export type Lesson = Schemas['Lesson'];

export const meKey = ['me'] as const;

/** Who is signed in; null when nobody is (a 401) */
export function useMe() {
  return useQuery({
    queryKey: meKey,
    queryFn: async (): Promise<Me | null> => {
      try {
        return await data(api.GET('/api/auth/me'));
      } catch (e) {
        if (e instanceof ApiFailure && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 60_000,
    retry: false,
  });
}

/** The cards of "Who first?" (pick.title), one request (docs/design.md 9) */
export const useStudentCards = () =>
  useQuery({ queryKey: ['students'], queryFn: () => data(api.GET('/api/students')), staleTime: 60_000 });

/** The kinds and instances of the period navigator */
export const usePeriods = (id: string) =>
  useQuery({
    queryKey: ['periods', id],
    queryFn: () => data(api.GET('/api/students/{id}/periods', { params: { path: { id } } })),
    staleTime: 5 * 60_000,
  });

/**
 * While the next period loads, the previous one stays on screen (dimmed by the screen); never another child's numbers
 * under this child's header (D53): the placeholder is kept only when it belongs to the same child
 */
const sameChild =
  (id: string) =>
  <T>(prev: T | undefined, query?: { queryKey: readonly unknown[] }): T | undefined =>
    query?.queryKey[1] === id ? prev : undefined;

type PeriodQuery = { period: 'week' | 'month' | 'term' | 'year'; offset: number };
const periodParams = (id: string, q: PeriodQuery) => ({ params: { path: { id }, query: q } });

/** Home (tabs.home) for one child and period */
export const useOverview = (id: string, q: PeriodQuery) =>
  useQuery({
    queryKey: ['overview', id, q.period, q.offset],
    queryFn: () => data(api.GET('/api/students/{id}/overview', periodParams(id, q))),
    placeholderData: sameChild(id),
  });

export type Home = paths['/api/students/{id}/home']['get']['responses'][200]['content']['application/json'];

/** Home (tabs.home; design.md 5.2, D68): one read, no period of its own */
export const useHome = (id: string) =>
  useQuery({
    queryKey: ['home', id],
    queryFn: () => data(api.GET('/api/students/{id}/home', { params: { path: { id } } })),
    placeholderData: sameChild(id),
  });

/** Every row of Attention (screen.events) for one child and period */
export const useEvents = (id: string, q: PeriodQuery) =>
  useQuery({
    queryKey: ['events', id, q.period, q.offset],
    queryFn: () => data(api.GET('/api/students/{id}/events', periodParams(id, q))),
    placeholderData: sameChild(id),
  });

/** The child's school: bells, terms, holidays (School more.school, the empty slots of a day) */
export const useSchool = (id: string) =>
  useQuery({
    queryKey: ['school', id],
    queryFn: () => data(api.GET('/api/students/{id}/school', { params: { path: { id } } })),
    staleTime: 60 * 60_000,
  });

/** Freshness of every account and child (the banner, D22) */
export const useSyncStatus = () =>
  useQuery({
    queryKey: ['sync-status'],
    queryFn: () => data(api.GET('/api/sync/status')),
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });

/**
 * Whether the server answers, and which version it runs: the update prompt names a newer one, and a failed check shows
 * the banner «no connection» over the data already on screen instead of an error (docs/running.md, updates)
 */
export const useServerHealth = () =>
  useQuery({
    queryKey: ['health'],
    queryFn: () => data(api.GET('/api/health')),
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    retry: false,
    // asked even when the device says it is offline: its failure is how the app knows the server is away (the worker
    // never answers it from the device, sw-rules.ts)
    networkMode: 'always',
  });

export type FeedItem = Schemas['FeedItem'];
export type FinalCell = Schemas['FinalCell'];
export type FinalsState = Schemas['FinalsState'];
export type TermRef = Schemas['TermRef'];
export type TermFinals = Schemas['TermFinals'];
export type YearFinals =
  paths['/api/students/{id}/finals/years']['get']['responses'][200]['content']['application/json'];

type FilterQuery = { comments: 'all' | 'only'; tags?: string; tagMode?: 'any' | 'all' };
const FEED_PAGE = 100;

export type Level = BandRole;

/**
 * Marks (screen.marks): the feed of the period under the mark filter, a page at a time; `level` is Marks' own filter
 * from the summary card (design.md 5.3), never sent by another screen
 */
export const useMarksFeed = (id: string, q: PeriodQuery, f: FilterQuery, level: Level | null = null) =>
  useInfiniteQuery({
    queryKey: ['marks', id, q.period, q.offset, f.comments, f.tags ?? '', f.tagMode ?? 'any', level ?? ''],
    queryFn: ({ pageParam }) =>
      data(
        api.GET('/api/students/{id}/marks', {
          params: {
            path: { id },
            query: { ...q, ...f, ...(level && { level }), cursor: pageParam, limit: FEED_PAGE },
          },
        }),
      ),
    initialPageParam: 0,
    getNextPageParam: (last) => last.next ?? undefined,
    placeholderData: sameChild(id),
  });

export type MarksSummary = NonNullable<
  paths['/api/students/{id}/marks/summary']['get']['responses'][200]['content']['application/json']['summary']
>;

/** Marks' summary card (design.md 5.3): the period against the one before of its kind, under the tag filter */
export const useMarksSummary = (id: string, q: PeriodQuery, f: FilterQuery) =>
  useQuery({
    queryKey: ['marks-summary', id, q.period, q.offset, f.comments, f.tags ?? '', f.tagMode ?? 'any'],
    queryFn: () =>
      data(api.GET('/api/students/{id}/marks/summary', { params: { path: { id }, query: { ...q, ...f } } })),
    placeholderData: sameChild(id),
  });

/** Finals (finals.screen) → terms: the current year's terms, every subject's cells, last year's finals */
export const useTermFinals = (id: string) =>
  useQuery({
    queryKey: ['finals', id, 'terms'],
    queryFn: () => data(api.GET('/api/students/{id}/finals/quarters', { params: { path: { id } } })),
    placeholderData: sameChild(id),
  });

/** Finals → Years (finals.years) */
export const useYearFinals = (id: string) =>
  useQuery({
    queryKey: ['finals', id, 'years'],
    queryFn: () => data(api.GET('/api/students/{id}/finals/years', { params: { path: { id } } })),
    placeholderData: sameChild(id),
  });

export type SubjectInfo = Schemas['SubjectInfo'];
export type Hint = Schemas['Hint'];
export type GoalRow = Schemas['GoalRow'];
/** A palette key of docs/tokens.json, or null for "Auto" (color.auto.title) */
export type SubjectColor = NonNullable<
  paths['/api/students/{id}/subjects/{subjectId}/color']['put']['requestBody']
>['content']['application/json']['color'];

export type SubjectRowData = NonNullable<ReturnType<typeof useSubjects>['data']>['subjects'][number];

/** Subjects (screen.subjects): every subject of the child under the period, the mark filter and the order */
export const useSubjects = (id: string, q: PeriodQuery, f: FilterQuery, sort: SubjectSort) =>
  useQuery({
    queryKey: ['subjects', id, q.period, q.offset, f.comments, f.tags ?? '', f.tagMode ?? 'any', sort],
    queryFn: () =>
      data(api.GET('/api/students/{id}/subjects', { params: { path: { id }, query: { ...q, ...f, sort } } })),
    placeholderData: sameChild(id),
  });

const subjectKey = (id: string, subjectId: string, q: PeriodQuery, f: FilterQuery) =>
  ['subject', id, subjectId, q.period, q.offset, f.comments, f.tags ?? '', f.tagMode ?? 'any'] as const;

/** The subject screen: everything it shows for the period and the filter */
export const useSubject = (id: string, subjectId: string, q: PeriodQuery, f: FilterQuery) =>
  useQuery({
    queryKey: subjectKey(id, subjectId, q, f),
    queryFn: () =>
      data(
        api.GET('/api/students/{id}/subjects/{subjectId}', {
          params: { path: { id, subjectId }, query: { ...q, ...f } },
        }),
      ),
    placeholderData: sameChild(id),
  });

export type SubjectDetail = NonNullable<ReturnType<typeof useSubject>['data']>;

/** Trend (stat.trend) of one subject */
export const useSubjectTrend = (id: string, subjectId: string, q: PeriodQuery, f: FilterQuery) =>
  useQuery({
    queryKey: ['subject-trend', id, subjectId, q.period, q.offset, f.comments, f.tags ?? '', f.tagMode ?? 'any'],
    queryFn: () =>
      data(
        api.GET('/api/students/{id}/subjects/{subjectId}/trend', {
          params: { path: { id, subjectId }, query: { ...q, ...f } },
        }),
      ),
    placeholderData: sameChild(id),
  });

/**
 * "Subject settings" (subject.settings.title; design.md 5.4, 6.6): the colour and the goal, applied at once behind the
 * sheet (the subject's answers are patched in the cache), then everything of the child is read again: the colour is on every stripe
 */
export function useSubjectSettings(id: string, subjectId: string) {
  const client = useQueryClient();
  const patch = (fn: (d: SubjectDetail) => SubjectDetail) =>
    client.setQueriesData<SubjectDetail>({ queryKey: ['subject', id, subjectId] }, (d) => (d ? fn(d) : d));
  const refresh = () => client.invalidateQueries({ predicate: (q) => q.queryKey[1] === id });
  const color = useMutation({
    mutationFn: (value: SubjectColor) =>
      data(
        api.PUT('/api/students/{id}/subjects/{subjectId}/color', {
          params: { path: { id, subjectId } },
          body: { color: value },
        }),
      ),
    onMutate: (value) => patch((d) => ({ ...d, subject: { ...d.subject, color: value } })),
    onSettled: refresh,
  });
  const goal = useMutation({
    mutationFn: (value: number | null) =>
      data(
        api.PUT('/api/students/{id}/subjects/{subjectId}/goal', {
          params: { path: { id, subjectId } },
          body: { termGoal: value },
        }),
      ),
    onMutate: (value) => patch((d) => ({ ...d, settings: { ...d.settings, goal: value } })),
    onSettled: refresh,
  });
  return { color, goal };
}

export type Schedule = Schemas['Schedule'];
export type ScheduleLesson = Schedule['days'][number]['lessons'][number];
export type ScheduleQuery = { day: string } | { week: number };

/** Timetable (screen.schedule): one day or one week of lessons with their notes and "Worth a look"
 * (subject.attention; design.md 5.5) */
export const useSchedule = (id: string, q: ScheduleQuery) =>
  useQuery({
    queryKey: ['schedule', id, 'day' in q ? q.day : `week:${q.week}`],
    queryFn: () => data(api.GET('/api/students/{id}/schedule', { params: { path: { id }, query: q } })),
    placeholderData: sameChild(id),
  });

/** The days of the school year with lessons: where the navigator can step and what its picker counts */
export const useScheduleDays = (id: string) =>
  useQuery({
    queryKey: ['schedule-days', id],
    queryFn: () => data(api.GET('/api/students/{id}/schedule/days', { params: { path: { id } } })),
    staleTime: 5 * 60_000,
  });

/**
 * The lesson menu (design.md 5.5, 6.5, D41): ready (lessonMenu.ready), "Lesson won't take place"
 * (lessonMenu.cancel) and own homework. The tick and the
 * cancellation show at once in every cached day and week of the child (the sheet closes, nothing scrolls), then
 * everything of the child is read again: Home's next day, the subject's coming lessons, the picker card.
 */
export function useLessonActions(id: string) {
  const client = useQueryClient();
  const me = useMe();
  const patch = (lessonId: string, fn: (l: ScheduleLesson) => ScheduleLesson) =>
    client.setQueriesData<Schedule>({ queryKey: ['schedule', id] }, (d) =>
      d
        ? {
            ...d,
            days: d.days.map((day) => ({ ...day, lessons: day.lessons.map((l) => (l.id === lessonId ? fn(l) : l)) })),
          }
        : d,
    );
  // Home's next day comes with the overview (simple mode) and with Home: its rows change at once too
  const patchOverview = (lessonId: string, fn: (l: Lesson) => Lesson) => {
    const next = <D extends { nextDay: Overview['nextDay'] }>(d: D | undefined) =>
      d?.nextDay
        ? { ...d, nextDay: { ...d.nextDay, lessons: d.nextDay.lessons.map((l) => (l.id === lessonId ? fn(l) : l)) } }
        : d;
    client.setQueriesData<Overview>({ queryKey: ['overview', id] }, next);
    client.setQueriesData<Home>({ queryKey: ['home', id] }, next);
  };
  const refresh = () =>
    client.invalidateQueries({ predicate: (q) => q.queryKey[1] === id || q.queryKey[0] === 'students' });
  const path = (lessonId: string) => ({ params: { path: { id, lessonId } } });
  const prep = useMutation({
    mutationFn: ({ lessonId, done }: { lessonId: string; done: boolean }) =>
      data(
        done
          ? api.PUT('/api/students/{id}/lessons/{lessonId}/prep', path(lessonId))
          : api.DELETE('/api/students/{id}/lessons/{lessonId}/prep', path(lessonId)),
      ),
    onMutate: ({ lessonId, done }) => {
      const ready = done
        ? { at: new Date().toISOString(), by: { name: me.data?.user.displayName ?? null, otherFamily: false } }
        : null;
      patch(lessonId, (l) => ({ ...l, ready }));
      patchOverview(lessonId, (l) => ({ ...l, ready }));
    },
    onSettled: refresh,
  });
  const cancel = useMutation({
    mutationFn: ({ lessonId, cancelled }: { lessonId: string; cancelled: boolean }) =>
      data(
        cancelled
          ? api.PUT('/api/students/{id}/lessons/{lessonId}/cancel', path(lessonId))
          : api.DELETE('/api/students/{id}/lessons/{lessonId}/cancel', path(lessonId)),
      ),
    onMutate: ({ lessonId, cancelled }) => patch(lessonId, (l) => ({ ...l, cancelled })),
    onSettled: refresh,
  });
  const homework = useMutation({
    mutationFn: (
      a:
        | { op: 'add'; lessonId: string; text: string }
        | { op: 'edit'; itemId: string; text: string }
        | { op: 'remove'; itemId: string },
    ): Promise<unknown> => {
      if (a.op === 'add')
        return data(
          api.POST('/api/students/{id}/lessons/{lessonId}/homework', { ...path(a.lessonId), body: { text: a.text } }),
        );
      const item = { params: { path: { id, itemId: a.itemId } } };
      return a.op === 'edit'
        ? data(api.PATCH('/api/students/{id}/homework/{itemId}', { ...item, body: { text: a.text } }))
        : data(api.DELETE('/api/students/{id}/homework/{itemId}', item));
    },
    onSettled: refresh,
  });
  return { prep, cancel, homework };
}

export type Tag = paths['/api/tags']['get']['responses'][200]['content']['application/json']['tags'][number];
export type TagBody = NonNullable<paths['/api/tags']['post']['requestBody']>['content']['application/json'];
export type TagHit =
  paths['/api/students/{id}/tag-hits']['get']['responses'][200]['content']['application/json']['hits'][number];
export type ChildTag =
  paths['/api/students/{id}/tags']['get']['responses'][200]['content']['application/json']['tags'][number];

/** Tags (tags.title; design.md 6.3): the family's tags the user sees, presets first */
export const useTags = () => useQuery({ queryKey: ['tags'], queryFn: () => data(api.GET('/api/tags')) });

/** The tags one child's lessons show (the filter sheet): a student's two families' same tags as one */
export const useChildTags = (id: string, enabled = true) =>
  useQuery({
    queryKey: ['child-tags', id],
    queryFn: () => data(api.GET('/api/students/{id}/tags', { params: { path: { id } } })),
    staleTime: 60_000,
    enabled: enabled && !!id,
  });

export type TagMarkCounts =
  paths['/api/students/{id}/tags/marks']['get']['responses'][200]['content']['application/json'];

/**
 * The tag sheet's counts (filter.tags.count, filter.tags.show): the period's marks, of one subject on the subject
 * screen, by the set of tags their lessons show; any ticking, any or all, is a sum over the sets, without a request
 */
export const useTagMarkCounts = (id: string, q: PeriodQuery, subjectId: string | undefined, enabled = true) =>
  useQuery({
    queryKey: ['tag-marks', id, q.period, q.offset, subjectId ?? ''],
    queryFn: () =>
      data(
        api.GET('/api/students/{id}/tags/marks', {
          params: { path: { id }, query: { ...q, ...(subjectId ? { subject: subjectId } : {}) } },
        }),
      ),
    placeholderData: sameChild(id),
    enabled: enabled && !!id,
  });

/** How many of these marks pass the ticked tags: any of them or all at once; nothing ticked, every mark */
export function tagMarkCount(c: TagMarkCounts, ticked: readonly string[], mode: 'any' | 'all') {
  if (!ticked.length) return c.total;
  const pass = (tags: readonly string[]) =>
    mode === 'all' ? ticked.every((t) => tags.includes(t)) : ticked.some((t) => tags.includes(t));
  return c.sets.reduce((n, s) => (pass(s.tags) ? n + s.count : n), 0);
}

/** The tag hits on a child's lessons still ahead: "In the timetable now" (tags.now), "Don't forget" (home.dontForget) */
export const useTagHits = (id: string, days: number, enabled = true) =>
  useQuery({
    queryKey: ['tag-hits', id, days],
    queryFn: () => data(api.GET('/api/students/{id}/tag-hits', { params: { path: { id }, query: { days } } })),
    enabled: enabled && !!id,
  });

/** After a tag changed: every child's notes, hits, filters and cards are read again */
export function useTagsChanged() {
  const client = useQueryClient();
  return () => client.invalidateQueries();
}

export type FamilyView = Schemas['Family'];

/** Family (family.title; design.md 5.6): members, diaries, children, join requests; admin and parents */
export const useFamily = (enabled = true) =>
  useQuery({ queryKey: ['family'], queryFn: () => data(api.GET('/api/family')), staleTime: 30_000, enabled });

export type ChildSync = Schemas['ChildSync'];

/** How one child's diary is read (family.sync.title; design.md 10.2, D63): the family's mode and the estimate's inputs */
export const useChildSync = (studentId: string, enabled = true) =>
  useQuery({
    queryKey: ['child-sync', studentId],
    queryFn: () => data(api.GET('/api/family/students/{id}/sync', { params: { path: { id: studentId } } })),
    staleTime: 30_000,
    enabled,
  });

export type SyncStatus = Schemas['SyncStatus'];

/** The run log of Sync (sync.title; design.md 5.6, 90 days kept) */
export const useSyncRuns = () =>
  useQuery({
    queryKey: ['sync-runs'],
    queryFn: () => data(api.GET('/api/sync/runs', { params: { query: { limit: 30 } } })),
    staleTime: 30_000,
  });

export type StudySession = Schemas['StudySession'];
export type StudyCurrent = NonNullable<
  paths['/api/students/{id}/study/current']['get']['responses'][200]['content']['application/json']['session']
>;
export type StudyPeriod = paths['/api/students/{id}/study']['get']['responses'][200]['content']['application/json'];
export type StudyQuery = (PeriodQuery | { from: string; to: string }) & { onlyTimer?: boolean; subject?: string };

/** The running or paused session of a child (the timer bar, StudyBar; design.md 6.7) */
export const useStudyCurrent = (id: string | null) =>
  useQuery({
    queryKey: ['study-current', id],
    queryFn: async () =>
      (await data(api.GET('/api/students/{id}/study/current', { params: { path: { id: id! } } }))).session,
    enabled: !!id,
    staleTime: 30_000,
  });

/** Study time of a period (screen.study, the Home and subject cards; design.md 5.8, 6.7) */
export const useStudy = (id: string, q: StudyQuery, enabled = true) =>
  useQuery({
    queryKey: ['study', id, JSON.stringify(q)],
    queryFn: () =>
      data(
        api.GET('/api/students/{id}/study', {
          params: {
            path: { id },
            query: {
              ...('from' in q ? { from: q.from, to: q.to } : { period: q.period, offset: q.offset }),
              onlyTimer: q.onlyTimer ? 'true' : 'false',
              ...(q.subject && { subject: q.subject }),
            },
          },
        }),
      ),
    placeholderData: sameChild(id),
    enabled,
  });

/** The start sheet (study.startSheet): the lessons of the next two weeks and "Soon" (study.soon) */
export const useStudyOptions = (id: string, enabled: boolean) =>
  useQuery({
    queryKey: ['study-options', id],
    queryFn: () => data(api.GET('/api/students/{id}/study/options', { params: { path: { id } } })),
    enabled,
  });

/** The timer's actions; every one refreshes the child's screens (times, ticks, the bar) */
export function useStudyActions(id: string) {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ predicate: (q) => q.queryKey[1] === id });
  const setCurrent = (s: StudyCurrent | null) => client.setQueryData(['study-current', id], s);
  const path = { params: { path: { id } } };
  const start = useMutation({
    mutationFn: (body: { subjectId?: string; lessonId?: string }) =>
      data(api.POST('/api/students/{id}/study/start', { ...path, body })),
    onSuccess: (r) => setCurrent(r.session),
    onSettled: refresh,
  });
  const pause = useMutation({
    mutationFn: (paused: boolean) =>
      data(
        paused ? api.POST('/api/students/{id}/study/pause', path) : api.POST('/api/students/{id}/study/resume', path),
      ),
    onSuccess: (r) => setCurrent(r.session),
    onSettled: refresh,
  });
  const stop = useMutation({
    mutationFn: () => data(api.POST('/api/students/{id}/study/stop', path)),
    onSuccess: () => setCurrent(null),
    onSettled: refresh,
  });
  return { start, pause, stop };
}

export type Notification = Schemas['Notification'];
const inboxKey = ['inbox'] as const;

/** The inbox (design.md 5.2b): what was sent to this person, newest first, a page at a time */
export const useInbox = () =>
  useInfiniteQuery({
    queryKey: [...inboxKey, 'list'],
    queryFn: ({ pageParam }) =>
      data(api.GET('/api/notifications', { params: { query: pageParam ? { before: pageParam } : {} } })),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => (last.more ? (last.items.at(-1)?.at ?? null) : null),
  });

/** The number on the bell: asked again every minute and when the app comes back to the front */
export const useUnread = (enabled = true) =>
  useQuery({
    queryKey: [...inboxKey, 'unread'],
    queryFn: () => data(api.GET('/api/notifications/unread')),
    enabled,
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });

/** Opening a row marks it read; "Mark all read" (notify.inbox.readAll) all of them */
export function useInboxRead() {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: inboxKey });
  const one = useMutation({
    mutationFn: (nid: string) => data(api.POST('/api/notifications/{nid}/read', { params: { path: { nid } } })),
    onSettled: refresh,
  });
  const all = useMutation({
    mutationFn: () => data(api.POST('/api/notifications/read-all')),
    onSettled: refresh,
  });
  return { one, all };
}

export type AlertRule = Schemas['AlertRule'];
const notifySettingsKey = ['notify-settings'] as const;

/** Notification settings (notify.settings.title; design.md 11): the person's rules and quiet hours */
export const useNotifySettings = () =>
  useQuery({
    queryKey: notifySettingsKey,
    queryFn: () => data(api.GET('/api/notifications/settings')),
    staleTime: 30_000,
  });

/** The server's Web Push key, or null when push is not set up there (lib/push.ts) */
export const usePushConfig = () =>
  useQuery({
    queryKey: ['push-config'],
    queryFn: () => data(api.GET('/api/push/config')),
    staleTime: Infinity,
  });

export type RuleBody = NonNullable<
  paths['/api/notifications/rules']['post']['requestBody']
>['content']['application/json'];
type RuleChange = NonNullable<
  paths['/api/notifications/rules/{rid}']['patch']['requestBody']
>['content']['application/json'];

/** "Check on data" (notify.check.title): how often a draft rule would have fired over two weeks */
export const useRuleCheck = (body: Omit<RuleBody, 'studentIds' | 'when' | 'enabled'> & { studentId: string }) =>
  useQuery({
    queryKey: ['rule-check', body],
    queryFn: () => data(api.POST('/api/notifications/rules/check', { body })),
    enabled: !!body.studentId,
    placeholderData: (prev) => prev,
  });

/** Switching a rule, changing or deleting it, and quiet hours */
export function useNotifySettingsChange() {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: notifySettingsKey });
  const rule = useMutation({
    mutationFn: ({ id, ...body }: { id: string } & RuleChange) =>
      data(api.PATCH('/api/notifications/rules/{rid}', { params: { path: { rid: id } }, body })),
    onSettled: refresh,
  });
  const quiet = useMutation({
    mutationFn: (body: { on?: boolean; from?: string; to?: string }) =>
      data(api.PATCH('/api/notifications/quiet-hours', { body })),
    onSettled: refresh,
  });
  return { rule, quiet, refresh };
}
