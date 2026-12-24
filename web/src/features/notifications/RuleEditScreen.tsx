import { activeBands, scaleUnit, scaleValues } from '@marksy/core';
import type { BandRole } from '@marksy/core';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { api, data } from '../../api/client';
import type { AlertRule } from '../../api/queries';
import {
  useMe,
  useNotifySettings,
  useNotifySettingsChange,
  useRuleCheck,
  useSubjects,
  useTags,
} from '../../api/queries';
import { Frame } from '../../app/Frame';
import { useContinueChild } from '../../app/guards';
import { errorText } from '../auth/errors';
import { BottomSheet } from '../../components/BottomSheet';
import { Button, FieldHint, FieldLabel, Pill } from '../../components/Field';
import { BackIcon } from '../../components/icons';
import { SectionHeader } from '../../components/Section';
import { SegmentedControl } from '../../components/SegmentedControl';
import { useScale } from '../../hooks/useStudent';
import { intlLocale, useT } from '../../i18n';
import {
  AVERAGE_MIN_MARKS,
  AVERAGE_PERIODS,
  AVERAGE_STEPS,
  averageCondOf,
  averageDirKey,
  clockTime,
  daysBeforeOf,
  DIGEST_EVENTS,
  stepText,
  ruleMoments,
  ruleSub,
  ruleTags,
  ruleTitle,
  SENT_EVENTS,
  TAG_MOMENTS,
} from '../../lib/alert-rule';
import type { TagMoment } from '../../lib/alert-rule';
import { numbers } from '../../lib/numbers';

// A notification rule (notify.edit.title / notify.edit.new; docs/design.md 11, the prototype's renderAlertEdit): the
// event, its condition in the child's own scale, for whom (a new rule only: a rule is about one child, so "All
// children" makes one per child), the subjects (for one child: subjects are the child's own), when it sends, and
// "Check on data" (notify.check.title): how often it would have fired over the last two weeks, matched by the server
// as the rules are. Only the events the app sends today are offered.

type Event = (typeof SENT_EVENTS)[number];
type Dir = 'any' | 'worse' | 'notWorse' | 'band';

interface Draft {
  event: Event;
  /** null: a new mark rule's default, "below the scale's first threshold" where the children share one scale */
  condition: Record<string, unknown> | null;
  subjects: string[];
  when: 'now' | 'evening';
  /** a new rule: every child, or one */
  target: 'all' | string;
}

/** Up to this many values are pills; a finer scale takes a number */
const MAX_VALUE_PILLS = 12;
/** "How many days before the lesson" (the prototype's choices) */
const DAYS_CHOICES = [1, 2, 3, 4, 5, 7];
const capital = (s: string, locale: string) => s.charAt(0).toLocaleUpperCase(locale) + s.slice(1);

export function RuleEditScreen() {
  const t = useT();
  const navigate = useNavigate();
  const { ruleId } = useParams();
  const me = useMe();
  const settings = useNotifySettings();
  const { rule: change, refresh } = useNotifySettingsChange();
  const kids = me.data?.students ?? [];
  const existing: AlertRule | undefined = ruleId ? settings.data?.rules.find((r) => r.id === ruleId) : undefined;
  const continued = useContinueChild();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const locale = intlLocale();

  const start: Draft = existing
    ? {
        event: (SENT_EVENTS as readonly string[]).includes(existing.event) ? (existing.event as Event) : 'mark',
        condition: existing.condition,
        subjects: existing.subjects,
        when: existing.when === 'evening' ? 'evening' : 'now',
        target: existing.studentId,
      }
    : {
        event: 'mark',
        condition: null,
        subjects: [],
        when: 'now',
        target: kids.length > 1 ? 'all' : (kids[0]?.id ?? ''),
      };
  const d = draft ?? start;
  const set = (patch: Partial<Draft>) => setDraft({ ...d, ...patch });

  // the child whose scale, subjects and data the form shows: the rule's, else the one picked, else the one on screen
  // (for every child: the one on screen if it has a scale this year, else the first that has one)
  const scaled = kids.filter((k) => k.gradingScale);
  const childId =
    d.target !== 'all'
      ? d.target
      : ((scaled.find((k) => k.id === continued) ?? scaled[0] ?? kids.find((k) => k.id === continued) ?? kids[0])?.id ??
        '');
  const child = kids.find((k) => k.id === childId);
  const scale = useScale(childId);
  const aboutOf = (target: string) => (target === 'all' ? kids : kids.filter((k) => k.id === target));
  // children on different scales share no value: "below 5" is not one rule on a 10-point and a 6-point scale, so a
  // rule for all of them takes any mark or a level, which every scale has (a child without marks this year has no
  // scale yet and differs from nobody)
  const mixedOf = (target: string) =>
    new Set(aboutOf(target).flatMap((k) => (k.gradingScale ? [k.gradingScale.id] : []))).size > 1;
  const about = aboutOf(d.target);
  const mixed = mixedOf(d.target);
  const first = scale?.thresholds[0];
  const cond = d.condition ?? (!mixed && first !== undefined ? { dir: 'worse', value: first } : { dir: 'any' });
  const subjects = useSubjects(childId, { period: 'year', offset: 0 }, { comments: 'all' }, 'alpha');
  // a tag rule: the family's tags it names (a default rule names presets), its moments, and N for "N days before"
  const familyTags = useTags().data?.tags ?? [];
  const tagCond = d.condition ?? {};
  const pickedTags = ruleTags(tagCond, familyTags).map((x) => x.id);
  const moments = ruleMoments(tagCond);
  const daysBefore = daysBeforeOf(tagCond);
  const setTagCond = (patch: { tags?: string[]; moments?: TagMoment[]; daysBefore?: number }) =>
    set({
      condition: {
        tags: patch.tags ?? pickedTags,
        moments: patch.moments ?? moments,
        daysBefore: patch.daysBefore ?? daysBefore,
      },
    });
  const tagCondition = { tags: pickedTags, moments, daysBefore };
  // an average rule: its step is stored in the child's numbers and offered in scale units (one by-10 point)
  const unit = scale ? scaleUnit(scale) : 1;
  const avg = averageCondOf(d.condition ?? {}, unit);
  const setAvg = (patch: Partial<typeof avg>) => set({ condition: { ...avg, ...patch } });
  const termKind = child?.capabilities.terms;
  const termWord = termKind && termKind !== 'none' ? termKind : null;
  const condition =
    d.event === 'mark'
      ? cond
      : d.event === 'tag'
        ? tagCondition
        : d.event === 'average'
          ? { ...avg }
          : // the homework digest keeps its time
            d.event === 'homework'
            ? (d.condition ?? {})
            : {};
  // a digest (the weekly summary, the homework for tomorrow) is about the whole day or week, at its own moment
  const weekly = DIGEST_EVENTS.includes(d.event);
  const check = useRuleCheck({
    studentId: childId,
    event: d.event,
    condition,
    subjects: d.target === 'all' ? [] : d.subjects,
  });

  // an event is offered where the provider has what it needs, for any child the rule may be about
  const has = (cap: 'attendance' | 'behaviour') => about.some((k) => k.capabilities[cap] !== 'none');
  const events = SENT_EVENTS.filter(
    (e) =>
      e === d.event ||
      ((e !== 'absence' || has('attendance')) &&
        (e !== 'comment' || has('behaviour')) &&
        // an average needs marks: a child with a scale this year
        (e !== 'average' || about.some((k) => k.gradingScale))),
  );

  if (ruleId && !existing)
    return (
      <Frame studentId={null}>
        <p className="px-5 pt-6 text-ink3">{settings.isError ? t('app.error') : t('app.loading')}</p>
      </Frame>
    );

  const dir = (typeof cond.dir === 'string' ? cond.dir : 'any') as Dir;
  const higher = scale?.higherIsBetter ?? true;
  const fmt = scale ? numbers(scale, locale) : null;
  const values = scale ? scaleValues(scale) : [];
  const value = typeof cond.value === 'number' ? cond.value : null;
  const bands: BandRole[] = scale ? activeBands(scale) : [];
  const setDir = (next: Dir) => {
    if (next === 'any') set({ condition: { dir: 'any' } });
    else if (next === 'band') set({ condition: { dir: 'band', band: bands.includes('top') ? 'top' : bands[0] } });
    else set({ condition: { dir: next, value: value ?? first ?? values[Math.floor(values.length / 2)] } });
  };
  const setTarget = (target: string) =>
    set({
      target,
      subjects: [],
      // a value chosen for one child does not carry over to children on other scales
      condition: mixedOf(target) && (dir === 'worse' || dir === 'notWorse') ? { dir: 'any' } : d.condition,
    });
  const dirs: { value: Dir; label: string }[] = [
    { value: 'any', label: t('notify.edit.dir.any') },
    ...(mixed
      ? []
      : [
          { value: 'worse' as Dir, label: t(higher ? 'notify.edit.dir.below' : 'notify.edit.dir.worse') },
          { value: 'notWorse' as Dir, label: t(higher ? 'notify.edit.dir.notBelow' : 'notify.edit.dir.notWorse') },
        ]),
    ...(bands.length ? [{ value: 'band' as Dir, label: t('notify.edit.dir.band') }] : []),
  ];
  const ready =
    d.event === 'tag'
      ? pickedTags.length > 0 && moments.length > 0
      : d.event === 'average'
        ? !!scale
        : d.event !== 'mark' || dir === 'any' || dir === 'band' || value !== null;

  const back = () => navigate('/more/notifications', { replace: true });
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await refresh();
      back();
    } catch (e) {
      setError(errorText(t, e));
    } finally {
      setBusy(false);
    }
  };
  const create = (studentIds: string[], body: Record<string, unknown>) =>
    data(
      api.POST('/api/notifications/rules', {
        body: {
          studentIds,
          event: d.event,
          condition: body,
          subjects: d.target === 'all' ? [] : d.subjects,
          when: d.when,
        },
      }),
    );
  const save = () =>
    void act(() =>
      existing
        ? change.mutateAsync({ id: existing.id, condition, subjects: d.subjects, when: d.when })
        : d.event === 'average' && d.target === 'all' && mixed
          ? // the same step in scale units is a different number on each scale: one rule per child, in its numbers
            Promise.all(
              kids.map((k) =>
                create([k.id], {
                  ...avg,
                  step: k.gradingScale ? (avg.step / unit) * scaleUnit(k.gradingScale) : avg.step,
                }),
              ),
            )
          : create(d.target === 'all' ? kids.map((k) => k.id) : [d.target], condition),
    );

  const preview = { event: d.event, condition, subjects: d.target === 'all' ? [] : d.subjects, when: d.when };
  const card = 'flex flex-col gap-3 rounded-lg bg-surface px-4 py-3.5 shadow-card';
  const subjectList = subjects.data?.subjects.map((s) => s.subject) ?? [];
  return (
    <Frame studentId={null}>
      <header className="flex items-center gap-2 px-5 pt-1.5 pb-3">
        <button
          type="button"
          onClick={back}
          aria-label={t('app.back')}
          className="relative -ml-2 grid size-9 place-items-center text-ink2 after:absolute after:-inset-1"
        >
          <BackIcon size={22} />
        </button>
        <h1 className="flex-1 text-h1">{existing ? t('notify.edit.title') : t('notify.edit.new')}</h1>
        {existing && (
          <button
            type="button"
            onClick={() => setConfirm(true)}
            className="min-h-11 px-1 text-[13px] font-bold text-band-critical-fg"
          >
            {t('notify.edit.delete')}
          </button>
        )}
      </header>
      <main className="flex flex-col gap-3.5 px-5 pb-5">
        <section className={card}>
          <FieldLabel>{t('notify.edit.event')}</FieldLabel>
          <div role="radiogroup" aria-label={t('notify.edit.event')} className="flex flex-col">
            {events.map((e) => (
              <button
                key={e}
                type="button"
                role="radio"
                aria-checked={d.event === e}
                disabled={!!existing && d.event !== e}
                onClick={() =>
                  set({
                    event: e,
                    condition:
                      e === 'mark'
                        ? { dir: 'any' }
                        : e === 'tag'
                          ? // the prototype's new tag rule: the test, as soon as it appears and the evening before
                            {
                              tags: familyTags.filter((x) => x.presetKey === 'test').map((x) => x.id),
                              moments: ['new', 'evening'],
                              daysBefore,
                            }
                          : e === 'average'
                            ? // the default rule's values: half a point, a week against the week before, two marks
                              { dir: 'down', step: 0.5 * unit, period: 'week', minMarks: 2 }
                            : {},
                  })
                }
                className="flex min-h-12 items-center gap-3 border-t border-line py-2 text-left first:border-t-0 disabled:opacity-50"
              >
                <span
                  aria-hidden
                  className={`size-5 flex-none rounded-full border-2 ${d.event === e ? 'border-[6px] border-accent' : 'border-line'}`}
                />
                <span className="flex min-w-0 flex-col">
                  <b className="text-[14px]">{t(`notify.event.${e}`)}</b>
                  <span className="text-[12.5px] text-ink3">{t(`notify.event.${e}.sub`)}</span>
                </span>
              </button>
            ))}
          </div>
          {existing && <FieldHint>{t('notify.edit.eventFixed')}</FieldHint>}
        </section>

        <section className={card}>
          <FieldLabel>{t('notify.edit.condition')}</FieldLabel>
          {d.event === 'mark' ? (
            <>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('notify.edit.condition')}>
                {dirs.map((o) => (
                  <Pill key={o.value} on={dir === o.value} onClick={() => setDir(o.value)}>
                    {o.label}
                  </Pill>
                ))}
              </div>
              {(dir === 'worse' || dir === 'notWorse') && fmt && (
                <div className="flex flex-col gap-1.5">
                  <FieldLabel>{t('notify.edit.value')}</FieldLabel>
                  {values.length <= MAX_VALUE_PILLS ? (
                    <div className="flex flex-wrap gap-1.5">
                      {values.map((v) => (
                        <Pill key={v} on={value === v} onClick={() => set({ condition: { dir, value: v } })}>
                          {fmt.value(v)}
                        </Pill>
                      ))}
                    </div>
                  ) : (
                    <input
                      type="number"
                      inputMode="decimal"
                      aria-label={t('notify.edit.value')}
                      min={scale?.min}
                      max={scale?.max}
                      step={scale?.step}
                      value={value ?? ''}
                      onChange={(e) =>
                        set({
                          condition: e.target.value === '' ? { dir } : { dir, value: Number(e.target.value) },
                        })
                      }
                      className="min-h-12 w-32 rounded-md border-[1.5px] border-line bg-surface px-3.5 py-3 text-ink focus:border-transparent focus:outline-2 focus:outline-accent"
                    />
                  )}
                </div>
              )}
              {dir === 'band' && fmt && (
                <div className="flex flex-col gap-1.5">
                  <FieldLabel>{t('notify.edit.band')}</FieldLabel>
                  <div className="flex flex-wrap gap-1.5">
                    {bands.map((b) => (
                      <Pill key={b} on={cond.band === b} onClick={() => set({ condition: { dir, band: b } })}>
                        {mixed ? t(`band.${b}`) : `${fmt.range(b)} · ${t(`band.${b}`)}`}
                      </Pill>
                    ))}
                  </div>
                </div>
              )}
              {mixed && <FieldHint>{t('notify.edit.mixedScales')}</FieldHint>}
            </>
          ) : d.event === 'tag' ? (
            <>
              <div className="flex flex-col gap-1.5">
                <FieldLabel>{t('notify.edit.tags')}</FieldLabel>
                {familyTags.length ? (
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('notify.edit.tags')}>
                    {familyTags.map((x) => (
                      <Pill
                        key={x.id}
                        on={pickedTags.includes(x.id)}
                        onClick={() =>
                          setTagCond({
                            tags: pickedTags.includes(x.id)
                              ? pickedTags.filter((id) => id !== x.id)
                              : [...pickedTags, x.id],
                          })
                        }
                      >
                        {x.name}
                      </Pill>
                    ))}
                  </div>
                ) : (
                  <FieldHint>{t('notify.edit.noTags')}</FieldHint>
                )}
              </div>
              <div className="flex flex-col gap-1.5">
                <FieldLabel>{t('notify.edit.moments')}</FieldLabel>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('notify.edit.moments')}>
                  {TAG_MOMENTS.map((m) => (
                    <Pill
                      key={m}
                      on={moments.includes(m)}
                      onClick={() =>
                        setTagCond({
                          moments: moments.includes(m) ? moments.filter((x) => x !== m) : [...moments, m],
                        })
                      }
                    >
                      {m === 'before' ? t('notify.moment.before', { count: daysBefore }) : t(`notify.moment.${m}`)}
                    </Pill>
                  ))}
                </div>
              </div>
              {moments.includes('before') && (
                <div className="flex flex-col gap-1.5">
                  <FieldLabel>{t('notify.edit.daysBefore')}</FieldLabel>
                  <div className="flex flex-wrap gap-1.5">
                    {DAYS_CHOICES.map((n) => (
                      <Pill key={n} on={daysBefore === n} onClick={() => setTagCond({ daysBefore: n })}>
                        {t('notify.edit.days', { count: n })}
                      </Pill>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : d.event === 'average' ? (
            <>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('notify.edit.condition')}>
                {(['down', 'up', 'any'] as const).map((v) => (
                  <Pill key={v} on={avg.dir === v} onClick={() => setAvg({ dir: v })}>
                    {t(`notify.edit.avg.dir.${averageDirKey(v, higher)}`)}
                  </Pill>
                ))}
              </div>
              <div className="flex flex-col gap-1.5">
                <FieldLabel>{t('notify.edit.avg.step')}</FieldLabel>
                <div className="flex flex-wrap gap-1.5">
                  {AVERAGE_STEPS.map((s) => (
                    <Pill key={s} on={Math.abs(avg.step - s * unit) < 1e-9} onClick={() => setAvg({ step: s * unit })}>
                      {stepText(s * unit, locale)}
                    </Pill>
                  ))}
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <FieldLabel>{t('notify.edit.avg.period')}</FieldLabel>
                <div className="flex flex-wrap gap-1.5">
                  {/* a term only where the diary has terms */}
                  {AVERAGE_PERIODS.filter((p) => p !== 'term' || termWord || avg.period === 'term').map((p) => (
                    <Pill key={p} on={avg.period === p} onClick={() => setAvg({ period: p })}>
                      {p === 'term' ? t(`term.${termWord ?? 'other'}`) : t(`period.${p}`)}
                    </Pill>
                  ))}
                </div>
                <FieldHint>
                  {capital(
                    t(
                      avg.period === 'term'
                        ? `notify.average.vs.term.${termWord ?? 'other'}`
                        : `notify.average.vs.${avg.period}`,
                    ),
                    locale,
                  )}
                </FieldHint>
              </div>
              <div className="flex flex-col gap-1.5">
                <FieldLabel>{t('notify.edit.avg.minMarks')}</FieldLabel>
                <div className="flex flex-wrap gap-1.5">
                  {AVERAGE_MIN_MARKS.map((n) => (
                    <Pill key={n} on={avg.minMarks === n} onClick={() => setAvg({ minMarks: n })}>
                      {String(n)}
                    </Pill>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <FieldHint>{t('notify.edit.noCondition')}</FieldHint>
          )}
        </section>

        {(!weekly || (!existing && kids.length > 1)) && (
          <section className={card}>
            {!existing && kids.length > 1 && (
              <div className="flex flex-col gap-1.5">
                <FieldLabel>{t('notify.edit.for')}</FieldLabel>
                <div className="flex flex-wrap gap-1.5">
                  <Pill on={d.target === 'all'} onClick={() => setTarget('all')}>
                    {t('notify.edit.for.all')}
                  </Pill>
                  {kids.map((k) => (
                    <Pill key={k.id} on={d.target === k.id} onClick={() => setTarget(k.id)}>
                      {k.name}
                    </Pill>
                  ))}
                </div>
              </div>
            )}
            {/* a digest is about the whole week or day: every subject, at its own moment */}
            {!weekly && (
              <div className="flex flex-col gap-1.5">
                <FieldLabel>{t('notify.edit.subjects')}</FieldLabel>
                {d.target === 'all' ? (
                  <FieldHint>{t('notify.edit.subjectsOne')}</FieldHint>
                ) : (
                  <>
                    <div className="flex flex-wrap gap-1.5">
                      {subjectList.map((s) => (
                        <Pill
                          key={s.id}
                          on={d.subjects.includes(s.id)}
                          onClick={() =>
                            set({
                              subjects: d.subjects.includes(s.id)
                                ? d.subjects.filter((x) => x !== s.id)
                                : [...d.subjects, s.id],
                            })
                          }
                        >
                          {s.name}
                        </Pill>
                      ))}
                    </div>
                    <FieldHint>{t('notify.edit.subjectsNote')}</FieldHint>
                  </>
                )}
              </div>
            )}
            {/* a tag rule's moments say when it sends; the summary comes at the end of the week (its sub says so) */}
            {d.event !== 'tag' && !weekly && (
              <div className="flex flex-col gap-1.5">
                <FieldLabel>{t('notify.edit.when')}</FieldLabel>
                <SegmentedControl
                  label={t('notify.edit.when')}
                  value={d.when}
                  onChange={(when) => set({ when })}
                  options={[
                    { value: 'now', label: t('notify.edit.when.now') },
                    { value: 'evening', label: t('notify.edit.when.evening', { time: clockTime('19:00', locale) }) },
                  ]}
                />
              </div>
            )}
          </section>
        )}

        {child && (
          <>
            <SectionHeader title={t('notify.check.title')} note={child.name} />
            <section className="flex flex-col gap-1 rounded-lg bg-surface px-4 py-3.5 shadow-card">
              <b className="text-[14px]">{ruleTitle(t, preview, scale, locale, familyTags)}</b>
              <span className="text-[12.5px] text-ink3">{ruleSub(t, preview, null, locale, termKind)}</span>
              {ready && !weekly && check.data && (
                <span className={`pt-1.5 text-[13px] ${check.data.count ? 'text-accent' : 'text-ink3'}`}>
                  {/* a tag rule looks two weeks ahead, the others two weeks back */}
                  {check.data.count
                    ? t(
                        d.event === 'tag'
                          ? check.data.count > check.data.lines.length
                            ? 'notify.check.aheadMore'
                            : 'notify.check.ahead'
                          : check.data.count > check.data.lines.length
                            ? 'notify.check.hitsMore'
                            : 'notify.check.hits',
                        { count: check.data.count, list: check.data.lines.join(', ') },
                      )
                    : t(d.event === 'tag' ? 'notify.check.aheadNone' : 'notify.check.none')}
                </span>
              )}
            </section>
          </>
        )}

        {error && <p className="m-0 text-[13px] font-semibold text-band-critical-fg">{error}</p>}
        <Button disabled={busy || !ready || !childId} onClick={save}>
          {existing ? t('notify.edit.save') : t('notify.edit.create')}
        </Button>
      </main>
      {existing && (
        <BottomSheet open={confirm} onClose={() => setConfirm(false)} label={t('notify.edit.delete')}>
          <p className="m-0 pb-2 text-[15px]">{t('notify.edit.deleteConfirm')}</p>
          <div className="flex flex-col gap-2">
            <Button
              ghost
              disabled={busy}
              onClick={() =>
                void act(() =>
                  data(api.DELETE('/api/notifications/rules/{rid}', { params: { path: { rid: existing.id } } })),
                )
              }
            >
              <span className="text-band-critical-fg">{t('notify.edit.deleteYes')}</span>
            </Button>
            <Button ghost onClick={() => setConfirm(false)}>
              {t('notify.edit.cancel')}
            </Button>
          </div>
        </BottomSheet>
      )}
    </Frame>
  );
}
