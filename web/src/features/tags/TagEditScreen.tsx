import { TAG_ICONS } from '@marksy/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router';
import { api, data } from '../../api/client';
import { useMe, useSubjects, useTags, useTagsChanged } from '../../api/queries';
import { Frame } from '../../app/Frame';
import { useContinueChild } from '../../app/guards';
import { errorText } from '../auth/errors';
import { BottomSheet } from '../../components/BottomSheet';
import { Button, Field } from '../../components/Field';
import { BackIcon, CheckIcon } from '../../components/icons';
import { LessonNote, TagNoteIcon } from '../../components/LessonRow';
import { ListCard, SectionHeader } from '../../components/Section';
import { SegmentedControl } from '../../components/SegmentedControl';
import { Switch } from '../../components/Switch';
import { useCapabilities, useSchoolTz } from '../../hooks/useStudent';
import { useT } from '../../i18n';
import { todayIn } from '../../lib/time';
import { bodyOf, HitRow } from './TagsScreen';
import type { TagDraft } from './TagsScreen';

// A tag (tagEdit.title / tagEdit.new; docs/design.md 6.3, the prototype's renderTagEdit): name, icon, tone with the
// note as it looks under a lesson, the words and where to look, the diary's lesson type "test" where the provider has
// lesson types, subjects, prep days, for whom (parents only: a student's own tag is theirs alone), and "Check on the
// timetable" (tagEdit.check): where the draft would land in the next two weeks, matched by the server and never
// stored. Deleting asks once: a deleted preset does not come back.

const PREP = [0, 1, 2, 3, 5, 7] as const;

const EMPTY: TagDraft = {
  name: '',
  icon: null,
  tone: 'normal',
  keywords: [],
  fields: ['topic', 'homework'],
  lessonTypes: null,
  subjectNames: [],
  studentIds: null,
  prepDays: null,
  enabled: true,
};

function Pill({ on, onClick, children }: { on: boolean; onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className="flex min-h-10 items-center gap-1.5 rounded-pill bg-surface2 px-3 text-[13px] font-bold text-ink2 aria-pressed:bg-accent-soft aria-pressed:text-accent"
    >
      {on && <CheckIcon size={15} />}
      {children}
    </button>
  );
}

function Label({ children }: { children: string }) {
  return <span className="text-[13px] font-bold text-ink2">{children}</span>;
}

function Hint({ children }: { children: string }) {
  return <span className="text-small text-ink3">{children}</span>;
}

export function TagEditScreen() {
  const t = useT();
  const navigate = useNavigate();
  const { tagId } = useParams();
  const me = useMe();
  const tags = useTags();
  const changed = useTagsChanged();
  const kids = me.data?.students ?? [];
  const student = me.data?.family?.role === 'student';
  const childId = useContinueChild() ?? kids[0]?.id ?? '';
  const child = kids.find((k) => k.id === childId);
  const caps = useCapabilities(childId);
  const tz = useSchoolTz(childId);
  const subjects = useSubjects(childId, { period: 'year', offset: 0 }, { comments: 'all' }, 'alpha');
  const existing = tagId ? tags.data?.tags.find((x) => x.id === tagId) : undefined;
  const [draft, setDraft] = useState<TagDraft | null>(null);
  const [word, setWord] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // a student's own tag is for them alone (the server takes nothing else)
  const start = existing ? bodyOf(existing) : { ...EMPTY, studentIds: student && childId ? [childId] : null };
  const d = draft ?? start;
  const set = (patch: Partial<TagDraft>) => setDraft({ ...d, ...patch });

  const ready = d.keywords.length > 0 || !!d.lessonTypes?.length;
  const check = useQuery({
    queryKey: ['tag-check', childId, d.keywords, d.fields, d.lessonTypes, d.subjectNames],
    queryFn: () =>
      data(
        api.POST('/api/students/{id}/tags/check', {
          params: { path: { id: childId } },
          body: { keywords: d.keywords, fields: d.fields, lessonTypes: d.lessonTypes, subjectNames: d.subjectNames },
        }),
      ),
    enabled: ready && !!childId,
    placeholderData: (prev) => prev,
  });

  const addWord = () => {
    const w = word.trim();
    if (!w) return;
    if (!d.keywords.some((k) => k.toLocaleLowerCase() === w.toLocaleLowerCase()) && d.keywords.length < 20)
      set({ keywords: [...d.keywords, w] });
    setWord('');
  };
  const toggleField = (f: 'topic' | 'homework') => {
    const has = d.fields.includes(f);
    // at least one place to look
    if (has && d.fields.length === 1) return;
    set({ fields: has ? d.fields.filter((x) => x !== f) : [...d.fields, f] });
  };
  const toggleSubject = (name: string) =>
    set({
      subjectNames: d.subjectNames.includes(name)
        ? d.subjectNames.filter((s) => s !== name)
        : [...d.subjectNames, name],
    });

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await changed();
      navigate('/more/tags', { replace: true });
    } catch (e) {
      setError(errorText(t, e));
    } finally {
      setBusy(false);
    }
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    const body = { ...d, name: d.name.trim() };
    void act(() =>
      existing
        ? data(api.PUT('/api/tags/{tagId}', { params: { path: { tagId: existing.id } }, body }))
        : data(api.POST('/api/tags', { body })),
    );
  };

  if (tagId && !existing)
    return (
      <Frame studentId={null}>
        <p className="px-5 pt-6 text-ink3">{tags.isError ? t('app.error') : t('app.loading')}</p>
      </Frame>
    );

  const names = [...new Set([...(subjects.data?.subjects.map((s) => s.subject.name) ?? []), ...d.subjectNames])];
  const card = 'flex flex-col gap-3 rounded-lg bg-surface px-4 py-3.5 shadow-card';
  return (
    <Frame studentId={null}>
      <header className="flex items-center gap-2 px-5 pt-1.5 pb-3">
        <button
          type="button"
          onClick={() => navigate('/more/tags')}
          aria-label={t('app.back')}
          className="relative -ml-2 grid size-9 place-items-center text-ink2 after:absolute after:-inset-1"
        >
          <BackIcon size={22} />
        </button>
        <h1 className="flex-1 text-h1">{existing ? t('tagEdit.title') : t('tagEdit.new')}</h1>
        {existing && (
          <button
            type="button"
            onClick={() => setConfirm(true)}
            className="min-h-11 px-1 text-[13px] font-bold text-band-critical-fg"
          >
            {t('tagEdit.delete')}
          </button>
        )}
      </header>
      <form onSubmit={save} className="flex flex-col gap-3.5 px-5 pb-5">
        <section className={card}>
          <Field
            label={t('tagEdit.name')}
            value={d.name}
            maxLength={40}
            placeholder={t('tagEdit.namePlaceholder')}
            onChange={(e) => set({ name: e.target.value })}
          />
          <div className="flex flex-col gap-1.5">
            <Label>{t('tagEdit.icon')}</Label>
            <div className="flex flex-wrap gap-2">
              {TAG_ICONS.map((i, n) => (
                <button
                  key={i}
                  type="button"
                  aria-pressed={d.icon === i}
                  aria-label={t('tagEdit.iconN', { n: n + 1 })}
                  onClick={() => set({ icon: d.icon === i ? null : i })}
                  className="grid size-11 place-items-center rounded-md bg-surface2 text-ink2 aria-pressed:bg-accent-soft aria-pressed:text-accent"
                >
                  <TagNoteIcon name={i} size={20} />
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>{t('tagEdit.tone')}</Label>
            <SegmentedControl
              label={t('tagEdit.tone')}
              value={d.tone}
              onChange={(tone) => set({ tone })}
              options={[
                { value: 'normal', label: t('tagEdit.tone.normal') },
                { value: 'important', label: t('tagEdit.tone.important') },
              ]}
            />
            <div className="pt-1 pl-14">
              <LessonNote tone={d.tone === 'important' ? 'low' : 'call'} icon={<TagNoteIcon name={d.icon} />}>
                <b className="text-ink">{d.name.trim() || t('tagEdit.title')}</b>
              </LessonNote>
            </div>
            <Hint>{t('tagEdit.toneNote')}</Hint>
          </div>
        </section>

        <section className={card}>
          <div className="flex flex-col gap-1.5">
            <Label>{t('tagEdit.words')}</Label>
            {d.keywords.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {d.keywords.map((k) => (
                  <button
                    key={k}
                    type="button"
                    aria-label={t('tagEdit.wordRemove', { word: k })}
                    onClick={() => set({ keywords: d.keywords.filter((x) => x !== k) })}
                    className="flex min-h-9 items-center gap-1.5 rounded-pill bg-accent-soft px-3 text-[13px] font-bold text-accent"
                  >
                    {k} <span aria-hidden>×</span>
                  </button>
                ))}
              </div>
            )}
            <div className="flex gap-2">
              <input
                value={word}
                maxLength={40}
                placeholder={t('tagEdit.wordPlaceholder')}
                aria-label={t('tagEdit.words')}
                onChange={(e) => setWord(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addWord();
                  }
                }}
                className="min-h-12 min-w-0 flex-1 rounded-md border-[1.5px] border-line bg-surface px-3.5 py-3 text-ink placeholder:text-ink3 focus:border-transparent focus:outline-2 focus:outline-accent"
              />
              <button
                type="button"
                onClick={addWord}
                disabled={!word.trim()}
                className="min-h-12 rounded-md bg-surface2 px-4 text-[14px] font-extrabold disabled:opacity-60"
              >
                {t('tagEdit.wordAdd')}
              </button>
            </div>
            <Hint>{t('tagEdit.wordsNote')}</Hint>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>{t('tagEdit.where')}</Label>
            <div className="flex flex-wrap gap-2">
              <Pill on={d.fields.includes('topic')} onClick={() => toggleField('topic')}>
                {t('tagEdit.where.topic')}
              </Pill>
              <Pill on={d.fields.includes('homework')} onClick={() => toggleField('homework')}>
                {t('tagEdit.where.homework')}
              </Pill>
            </div>
            <Hint>{t('tagEdit.whereNote')}</Hint>
          </div>
          {!!caps?.lessonTypes && (
            <div className="flex items-center gap-3">
              <span className="flex min-w-0 flex-1 flex-col">
                <b className="text-[14px]">{t('tagEdit.types')}</b>
                <Hint>{t('tagEdit.typesNote')}</Hint>
              </span>
              <Switch
                checked={!!d.lessonTypes?.includes('test')}
                onChange={(on) => set({ lessonTypes: on ? ['test'] : null })}
                label={t('tagEdit.types')}
              />
            </div>
          )}
          {names.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <Label>{t('tagEdit.subjects')}</Label>
              <div className="flex flex-wrap gap-1.5">
                {names.map((n) => (
                  <Pill key={n} on={d.subjectNames.includes(n)} onClick={() => toggleSubject(n)}>
                    {n}
                  </Pill>
                ))}
              </div>
              <Hint>{t('tagEdit.subjectsNote')}</Hint>
            </div>
          )}
        </section>

        <section className={card}>
          <div className="flex flex-col gap-1.5">
            <Label>{t('tagEdit.prep')}</Label>
            <div className="flex flex-wrap gap-1.5">
              {PREP.map((n) => (
                <Pill key={n} on={(d.prepDays ?? 0) === n} onClick={() => set({ prepDays: n || null })}>
                  {n ? String(n) : t('tagEdit.prep.none')}
                </Pill>
              ))}
            </div>
            <Hint>{t('tagEdit.prepNote')}</Hint>
          </div>
          {!student && kids.length > 1 && (
            <div className="flex flex-col gap-1.5">
              <Label>{t('tagEdit.for')}</Label>
              <div className="flex flex-wrap gap-1.5">
                <Pill on={d.studentIds === null} onClick={() => set({ studentIds: null })}>
                  {t('tagEdit.for.all')}
                </Pill>
                {kids.map((k) => (
                  <Pill
                    key={k.id}
                    on={d.studentIds?.length === 1 && d.studentIds[0] === k.id}
                    onClick={() => set({ studentIds: [k.id] })}
                  >
                    {k.name}
                  </Pill>
                ))}
              </div>
            </div>
          )}
        </section>

        {child && (
          <>
            <SectionHeader title={t('tagEdit.check')} note={t('tags.nowNote', { name: child.name })} />
            <ListCard>
              {ready && check.data?.hits.length ? (
                check.data.hits.map((h) => (
                  <HitRow key={h.lessonId} hit={h} today={todayIn(tz)} title={h.subjectName} />
                ))
              ) : (
                <div className="flex flex-col gap-1 py-4 text-center">
                  <b className="text-ink2">{t('tagEdit.checkEmpty')}</b>
                  <span className="text-small text-ink3">
                    {ready ? t('tagEdit.checkEmptyText') : t('tagEdit.checkNeedWord')}
                  </span>
                </div>
              )}
            </ListCard>
          </>
        )}

        {error && <p className="m-0 text-[13px] font-semibold text-band-critical-fg">{error}</p>}
        <Button type="submit" disabled={busy || !d.name.trim() || !ready}>
          {existing ? t('tagEdit.save') : t('tagEdit.create')}
        </Button>
      </form>
      {existing && (
        <BottomSheet open={confirm} onClose={() => setConfirm(false)} label={t('tagEdit.delete')}>
          <p className="m-0 pb-2 text-[15px]">{t('tagEdit.deleteConfirm', { name: existing.name })}</p>
          <div className="flex flex-col gap-2">
            <Button
              ghost
              disabled={busy}
              onClick={() =>
                void act(() => data(api.DELETE('/api/tags/{tagId}', { params: { path: { tagId: existing.id } } })))
              }
            >
              <span className="text-band-critical-fg">{t('tagEdit.deleteYes')}</span>
            </Button>
            <Button ghost onClick={() => setConfirm(false)}>
              {t('tagEdit.cancel')}
            </Button>
          </div>
        </BottomSheet>
      )}
    </Frame>
  );
}
