import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../app/App';
import { initI18n } from '../../i18n';
import { useDevice, useScheduleView } from '../../state/store';
import { fakeApi, KIDS } from '../../test/fake-api';

beforeAll(() => {
  initI18n('en');
});
beforeEach(() => {
  useDevice.setState({ pick: null, alwaysLast: false });
  useScheduleView.setState({ kind: 'day', day: null, week: 0 });
});

const [milena, mark] = KIDS as [(typeof KIDS)[number], (typeof KIDS)[number]];
// the fixtures' clock: Wednesday 21 October 2026, 19:12 at the school (test/setup.ts)
const tomorrow = `/s/${milena.id}/schedule?day=2026-10-22`;

const menuButtons = () => screen.queryAllByRole('button', { name: 'Lesson actions' });

describe('Timetable', () => {
  it('a day ahead: the late start, the gaps, the counts, "Worth a look" and the lesson notes', async () => {
    fakeApi({ signedIn: true });
    render(<App at={tomorrow} />);
    expect(await screen.findByText('From lesson 2, at 09:25')).toBeTruthy();
    expect(screen.getByText('Tomorrow')).toBeTruthy();
    expect(screen.getByText('no lesson')).toBeTruthy();
    expect(screen.getByText('free period')).toBeTruthy();
    expect(screen.getByText('ready 0 of 2')).toBeTruthy();
    expect(screen.getByText('1 test')).toBeTruthy();
    // "Worth a look" (subject.attention): the tag, the subject, which lesson, the diary's words
    const attention = screen.getByRole('region', { name: 'Worth a look' });
    expect(within(attention).getByText('Контрольная · Физика')).toBeTruthy();
    expect(within(attention).getByText('tomorrow, lesson 4')).toBeTruthy();
    expect(within(attention).getByText('topic: К/р №2 по теме «Сила тока»')).toBeTruthy();
    // the notes of an upcoming lesson: subgroup, facts, signal; the tip with the action first
    expect(screen.getByText('room 206 · 2-я подгруппа')).toBeTruthy();
    // the average of the quarter that holds the lesson (D65)
    expect(screen.getByText('Average for the quarter:')).toBeTruthy();
    // the last marks, newest first by default; the first quarter's mark in its capsule, named before its marks
    const capsule = document.querySelector('[data-earlier-term="1"]')!;
    expect(capsule.textContent).toBe('Qtr IQuarter I8');
    expect(screen.getByText('No mark for a while, may be asked')).toBeTruthy();
    expect(screen.getByText('5 lessons without a mark; a chance to volunteer', { exact: false })).toBeTruthy();
    expect(screen.getByText('Last mark: 14 Oct, 5 lessons ago')).toBeTruthy();
    expect(screen.getByText('Go over what did not work last time')).toBeTruthy();
    expect(screen.getByText('No marks in this subject this year yet')).toBeTruthy();
    expect(screen.getByText('Lab work')).toBeTruthy();
    expect(menuButtons()).toHaveLength(2);
  });

  it('the last marks follow the viewer’s own order and scope (D65)', async () => {
    fakeApi({ signedIn: true, appearance: { lastMarksOrder: 'oldest' } });
    const { unmount } = render(<App at={tomorrow} />);
    const last = (await screen.findByText('Last marks:')).parentElement!;
    // oldest first: the first quarter's capsule, then this quarter's 6 and 9
    expect(last.textContent).toBe('Last marks:Qtr IQuarter I869');
    unmount();

    fakeApi({ signedIn: true, appearance: { lastMarksScope: 'term' } });
    render(<App at={tomorrow} />);
    const own = (await screen.findByText('Last marks:')).parentElement!;
    expect(own.textContent).toBe('Last marks:96');
    expect(document.querySelector('[data-earlier-term]')).toBeNull();
  });

  it('this term only with no marks in it: the average says so and the last marks are not shown', async () => {
    const q = (index: number) => ({ kind: 'quarter', index, shortLabel: null });
    const chip = (id: string, raw: string) => ({
      id,
      values: [Number(raw)],
      raw,
      kind: 'numeric',
      band: 'good',
      term: q(1),
    });
    const lessonFacts = {
      term: q(2),
      average: null,
      last: [chip('a', '7'), chip('b', '8')],
      lastDate: '2026-10-14',
      since: 3,
    };
    fakeApi({ signedIn: true, appearance: { lastMarksScope: 'term' }, lessonFacts });
    const { unmount } = render(<App at={tomorrow} />);
    expect(await screen.findByText('No marks in this quarter yet')).toBeTruthy();
    expect(screen.queryByText('Last marks:')).toBeNull();
    // the last mark and the lessons since ignore the scope
    expect(screen.getByText('Last mark: 14 Oct, 3 lessons ago')).toBeTruthy();
    unmount();
    // the school year: the earlier quarter's marks in their capsule
    fakeApi({ signedIn: true, lessonFacts });
    render(<App at={tomorrow} />);
    expect(await screen.findByText('Last marks:')).toBeTruthy();
    expect(document.querySelector('[data-earlier-term="1"]')).toBeTruthy();
  });

  it('the words follow the school’s own periods: a trimester, a diary without terms', async () => {
    const base = { average: 8.5, last: [], lastDate: '2026-10-14', since: 1 };
    fakeApi({ signedIn: true, lessonFacts: { ...base, term: { kind: 'trimester', index: 1, shortLabel: null } } });
    const { unmount } = render(<App at={tomorrow} />);
    expect(await screen.findByText('Average for the trimester:')).toBeTruthy();
    unmount();
    fakeApi({ signedIn: true, lessonFacts: { ...base, term: null } });
    render(<App at={tomorrow} />);
    expect(await screen.findByText('Average for the school year:')).toBeTruthy();
  });

  it('a day that has passed keeps only the mark, the absence, the teacher’s comment and the tags; no ⋯ menu', async () => {
    fakeApi({ signedIn: true });
    render(<App at={`/s/${milena.id}/schedule?day=2026-10-21`} />);
    expect(await screen.findByText('Mark for the lesson:')).toBeTruthy();
    expect(screen.getByText('“Аккуратная работа”')).toBeTruthy();
    expect(screen.getByText('Missed the lesson')).toBeTruthy();
    expect(screen.getByText('Teacher: “Нет домашнего задания”')).toBeTruthy();
    // the tag says what the lesson was; "Set: …" (lesson.taggedHomework) was preparation and goes
    expect(screen.getByText('Сочинение')).toBeTruthy();
    expect(screen.getByText('Написать сочинение', { exact: false })).toBeTruthy();
    expect(screen.queryByText(/^Set: /)).toBeNull();
    expect(screen.queryByText('Average for the quarter:')).toBeNull();
    expect(menuButtons()).toHaveLength(0);
    // no "ready N of M" (schedule.ready): nothing is ahead
    expect(screen.queryByText(/ready \d of/)).toBeNull();
  });

  it('the ⋯ menu: "Study", "ready", then homework, then "Lesson won’t take place"; a choice changes the row at once', async () => {
    const api = fakeApi({ signedIn: true });
    const user = userEvent.setup();
    render(<App at={tomorrow} />);
    await screen.findByText('From lesson 2, at 09:25');
    await user.click(menuButtons()[0]!);
    const sheet = screen.getByRole('dialog', { name: 'Алгебра · lesson 2, tomorrow 09:25' });
    const titles = within(sheet)
      .getAllByRole('button')
      .map((b) => b.querySelector('b')?.textContent);
    // the timer first (lessonMenu.study); the lesson has the diary's homework: no "Add homework" (lessonMenu.addHomework)
    expect(titles).toEqual(['Study', 'Mark as ready', 'Lesson won’t take place']);
    await user.click(within(sheet).getByText('Mark as ready'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await screen.findByText('Ready')).toBeTruthy();
    expect(api.calls).toContain('PUT /api/students/kid-milena/lessons/l2/prep');
    expect(await screen.findByText('ready 1 of 2')).toBeTruthy();

    // own homework on a lesson the diary has none for
    await user.click(menuButtons()[1]!);
    await user.click(within(screen.getByRole('dialog')).getByText('Add homework'));
    await user.type(screen.getByPlaceholderText('What was set: a section, exercises, learn by heart…'), 'Параграф 12');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(api.bodies['POST /api/students/kid-milena/lessons/l4/homework']).toEqual({ text: 'Параграф 12' });
    expect(await screen.findByText('Параграф 12')).toBeTruthy();

    // "Lesson won’t take place": struck through, out of the counts and of "Worth a look"; "Bring the lesson back" only
    await user.click(menuButtons()[1]!);
    await user.click(within(screen.getByRole('dialog')).getByText('Lesson won’t take place'));
    expect(await screen.findByText('1 cancelled', { exact: false })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Worth a look' })).toBeNull();
    await user.click(menuButtons()[1]!);
    const back = screen.getByRole('dialog');
    expect(
      within(back)
        .getAllByRole('button')
        .map((b) => b.querySelector('b')?.textContent),
    ).toEqual(['Bring the lesson back']);
  });

  it('a refused action brings the sheet back with the reason', async () => {
    fakeApi({ signedIn: true, lessonRefuses: 'lesson_passed' });
    const user = userEvent.setup();
    render(<App at={tomorrow} />);
    await screen.findByText('From lesson 2, at 09:25');
    await user.click(menuButtons()[0]!);
    await user.click(within(screen.getByRole('dialog')).getByText('Mark as ready'));
    expect(await screen.findByText('The lesson has already passed: nothing to change any more.')).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('the bar steps over days without lessons, goes forward as far as lessons are known and comes back', async () => {
    fakeApi({ signedIn: true });
    const user = userEvent.setup();
    render(<App at={tomorrow} />);
    await screen.findByText('Tomorrow');
    // away from today: the dated glyph that comes back
    expect(screen.getByRole('button', { name: 'Back to today' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Later' }));
    expect(await screen.findByText('Friday')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Later' }).hasAttribute('disabled')).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Back to today' }));
    expect(await screen.findByRole('button', { name: /^Day and week: Today/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Back to today' })).toBeNull();
    // the first day with lessons: nothing earlier
    expect(screen.getByRole('button', { name: 'Earlier' }).hasAttribute('disabled')).toBe(true);
  });

  it('the sheet picks a day with lessons or a week; its presets and dots come from the diary', async () => {
    fakeApi({ signedIn: true });
    const user = userEvent.setup();
    render(<App at={`/s/${milena.id}/schedule`} />);
    await user.click(await screen.findByRole('button', { name: /^Day and week: Today/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Day and week' });
    for (const name of ['Today', 'Tomorrow', 'This week', 'Next week'])
      expect(within(sheet).getByRole('button', { name })).toBeTruthy();
    // Day: only days with lessons can be picked; the test tag's dot has its legend
    expect(within(sheet).getByRole('button', { name: '22 October' }).hasAttribute('disabled')).toBe(false);
    expect(within(sheet).getByRole('button', { name: '24 October' }).hasAttribute('disabled')).toBe(true);
    expect(within(sheet).getByText('test')).toBeTruthy();
    await user.click(within(sheet).getByRole('button', { name: '23 October' }));
    expect(await screen.findByRole('button', { name: /^Day and week: Friday/ })).toBeTruthy();
    // Week: a row is a week; the holiday week ahead is reachable, a week with nothing is not
    await user.click(within(sheet).getByRole('button', { name: 'Week' }));
    expect(within(sheet).getByRole('button', { name: 'Week 19–25 Oct', pressed: true })).toBeTruthy();
    expect(within(sheet).getByRole('button', { name: 'Week 12–18 Oct' }).hasAttribute('disabled')).toBe(true);
    await user.click(within(sheet).getByRole('button', { name: 'Week 26 Oct – 1 Nov' }));
    expect(await screen.findByRole('button', { name: /^Day and week: Next week/ })).toBeTruthy();
    await user.click(within(sheet).getByRole('button', { name: 'This week' }));
    expect(await screen.findByRole('button', { name: /^Day and week: This week/ })).toBeTruthy();
  });

  it('a Sunday-first person: the week is 18–24 Oct, the calendar starts on Sunday, the list still on Monday', async () => {
    fakeApi({ signedIn: true, weekStart: 0 });
    const user = userEvent.setup();
    render(<App at={`/s/${milena.id}/schedule`} />);
    await user.click(await screen.findByRole('button', { name: /^Day and week: Today/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Day and week' });
    await user.click(within(sheet).getByRole('button', { name: 'Week' }));
    expect(within(sheet).getByRole('button', { name: 'Week 18–24 Oct', pressed: true })).toBeTruthy();
    expect(within(sheet).getAllByText(/^(Sun|Mon)$/)[0]!.textContent).toBe('Sun');
    expect(await screen.findByRole('button', { name: 'Day and week: This week, 18–24 Oct' })).toBeTruthy();
  });

  it('on a day without lessons Day opens on the next day with lessons', async () => {
    // the school's today is Sunday 18 October: the next day with lessons in the fixtures is Wednesday 21 October
    const api = fakeApi({ signedIn: true, scheduleToday: '2026-10-18' });
    render(<App at={`/s/${milena.id}/schedule`} />);
    expect(await screen.findByText('Teacher: “Нет домашнего задания”')).toBeTruthy();
    expect(api.urls).toContain('GET /api/students/kid-milena/schedule?day=2026-10-21');
  });

  it('a diary without a timetable: an empty state, the tab stays for the other child', async () => {
    fakeApi({ signedIn: true });
    render(<App at={`/s/${mark.id}/schedule`} />);
    expect(await screen.findByText('This diary has no timetable')).toBeTruthy();
    // the title only: no Day / Week and no navigator with dead arrows
    expect(screen.queryByRole('button', { name: 'Day' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Later' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Timetable' })).toBeTruthy();
  });
});
