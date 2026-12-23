import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../app/App';
import { initI18n } from '../../i18n';
import { useDevice, usePeriod } from '../../state/store';
import { fakeApi, HOME, KIDS } from '../../test/fake-api';

beforeAll(() => {
  initI18n('en');
});
beforeEach(() => {
  useDevice.setState({ pick: null, alwaysLast: false });
  usePeriod.setState({ kind: 'week', offset: 0 });
});

const [milena, mark] = KIDS as [(typeof KIDS)[number], (typeof KIDS)[number]];

describe('Home', () => {
  it('a child with marks: "Now", the term card, the last day, Attention, the finals, the month, the next day', async () => {
    const api = fakeApi({ signedIn: true });
    render(<App at={`/s/${milena.id}`} />);
    expect(await screen.findByText('Now · lesson 3')).toBeTruthy();
    expect(screen.getByText('room 206 · until 10:40')).toBeTruthy();
    // the term card: the calendar's name, the week, the school days left; the term against last year's last term
    const term = document.querySelector('[data-home="term"]') as HTMLElement;
    expect(within(term).getByText('Quarter I')).toBeTruthy();
    expect(within(term).getByText('Week 8 of 8')).toBeTruthy();
    expect(within(term).getByText('3 school days left')).toBeTruthy();
    expect(within(term).getByText('Quarter I average')).toBeTruthy();
    expect(within(term).getByText('7.6')).toBeTruthy();
    expect(term.textContent).toContain('in Quarter IV last year 8.0');
    expect(within(term).getByText('Last month')).toBeTruthy();
    expect(term.textContent).toContain('before that 7.9');
    expect(within(term).getAllByText('a bit worse')).toHaveLength(2);
    // the last day: newest first, then "All marks" (home.toMarks)
    expect(screen.getByText('Quiz · Пересдача во вторник')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'All marks' })).toBeTruthy();
    // Attention: five rows, then "Show all" (home.showAll)
    expect(screen.getByText('5 of 7')).toBeTruthy();
    expect(screen.getByText('Физика: the average is falling')).toBeTruthy();
    // the month card's comparison, whatever the shared period says (week here)
    expect(screen.getByText('was 6.0, now 4.0 over the month · 2 marks')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Show all · 7' })).toBeTruthy();
    // the finals forecast: two bars, the verdict and the shift in words, the edge rows, "All finals"
    const finals = document.querySelector('[data-home="finals"]') as HTMLElement;
    expect(within(finals).getByRole('heading', { name: 'Finals forecast' })).toBeTruthy();
    expect(within(finals).getByText('12 subjects')).toBeTruthy();
    expect(within(finals).getByText('if everything stays as it is now')).toBeTruthy();
    expect(within(finals).getByText('Now')).toBeTruthy();
    expect(within(finals).getByText('Qtr IV 25/26')).toBeTruthy();
    expect(within(finals).getByText('So far a bit worse than in Quarter IV last year')).toBeTruthy();
    expect(within(finals).getByText('1 subject fewer at 9–10, 1 more below 7')).toBeTruthy();
    expect(within(finals).getByText('May get worse')).toBeTruthy();
    expect(within(finals).getByText('if the next one is 6 or lower')).toBeTruthy();
    expect(within(finals).getByText('May get better')).toBeTruthy();
    expect(within(finals).getByText('if the next one is 10 or higher')).toBeTruthy();
    expect(within(finals).getByRole('button', { name: 'All finals' })).toBeTruthy();
    // what changed this month: one row per subject with its marks
    const month = document.querySelector('[data-home="month"]') as HTMLElement;
    expect(within(month).getByRole('heading', { name: 'What changed this month' })).toBeTruthy();
    expect(within(month).getByText('Dropped')).toBeTruthy();
    expect(within(month).getByText('Физика')).toBeTruthy();
    expect(within(month).queryByText('Rose')).toBeNull();
    // the next day, then "Whole timetable"
    expect(screen.getByText('from lesson 2, at 09:25', { exact: false })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Whole timetable' })).toBeTruthy();
    // no period bar, no week tiles, no Statistics; one read
    expect(screen.queryByRole('button', { name: /^Period/ })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Statistics' })).toBeNull();
    expect(screen.queryByText('was 8.2')).toBeNull();
    expect(api.calls).toContain(`GET /api/students/${milena.id}/home`);
    expect(api.calls).not.toContain(`GET /api/students/${milena.id}/overview`);
    expect(api.calls).not.toContain(`GET /api/students/${milena.id}/trend`);
  });

  it('a class without marks: lessons and homework of this week instead, no term, finals or month cards', async () => {
    fakeApi({ signedIn: true });
    render(<App at={`/s/${mark.id}`} />);
    expect(await screen.findByText('Lessons')).toBeTruthy();
    expect(screen.getByText('Homework')).toBeTruthy();
    expect(screen.getByText('was 16')).toBeTruthy();
    expect(screen.getByText('Lessons are over')).toBeTruthy();
    expect(screen.getByText('All calm')).toBeTruthy();
    expect(document.querySelector('[data-home]')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Period/ })).toBeNull();
  });

  it('Home never reads the period Marks was left on', async () => {
    usePeriod.setState({ kind: 'year', offset: 1 });
    const api = fakeApi({ signedIn: true });
    render(<App at={`/s/${milena.id}`} />);
    expect(await screen.findByText('Quarter I average')).toBeTruthy();
    const read = api.urls.filter((u) => u.includes('/home'));
    expect(read).toEqual([`GET /api/students/${milena.id}/home`]);
    expect(usePeriod.getState()).toMatchObject({ kind: 'year', offset: 1 });
  });

  it('while finals are posted: solid and striped parts, the key, "posted not as it came out", the rest in one line', async () => {
    const home = HOME[milena.id]!;
    const finals = home.finals as Record<string, Record<string, unknown>>;
    fakeApi({
      signedIn: true,
      home: {
        finals: {
          ...finals,
          card: {
            ...finals.card,
            phase: 'posting',
            postedCount: 8,
            nowPosted: { critical: 0, low: 2, good: 4, top: 2 },
            nowProjected: { critical: 0, low: 1, good: 2, top: 1 },
            differs: [{ subject: { id: 'sub-bio', name: 'Биология', color: null }, expected: 8, posted: 7 }],
            asExpected: 7,
            hasExpected: true,
          },
        },
      },
    });
    render(<App at={`/s/${milena.id}`} />);
    const card = (await screen.findByRole('heading', { name: 'Quarter I finals' })).closest(
      '[data-home]',
    ) as HTMLElement;
    expect(within(card).getByText('8 of 12 posted')).toBeTruthy();
    expect(within(card).getByText('Qtr I')).toBeTruthy();
    expect(within(card).getByText('posted')).toBeTruthy();
    expect(within(card).getByText('forecast so far')).toBeTruthy();
    expect(within(card).getByText('Posted differently from how it came out')).toBeTruthy();
    expect(within(card).getByText('posted lower than it came out')).toBeTruthy();
    expect(within(card).getByText('7 more posted as they came out.')).toBeTruthy();
    expect(within(card).getByText('Not posted yet · may still move')).toBeTruthy();
    expect(card.querySelectorAll('.bg-forecast').length).toBeGreaterThan(0);
  });

  it('all posted: the verdict without "so far", no edge rows', async () => {
    const home = HOME[milena.id]!;
    const finals = home.finals as Record<string, Record<string, unknown>>;
    fakeApi({
      signedIn: true,
      home: {
        term: { ...(home.term as object), finalsPosted: true },
        finals: {
          ...finals,
          card: {
            ...finals.card,
            phase: 'posted',
            postedCount: 12,
            nowPosted: { critical: 0, low: 3, good: 6, top: 3 },
            nowProjected: { critical: 0, low: 0, good: 0, top: 0 },
            differs: [],
            asExpected: 12,
            hasExpected: true,
            down: [],
            up: [],
          },
        },
      },
    });
    render(<App at={`/s/${milena.id}`} />);
    const card = (await screen.findByRole('heading', { name: 'Quarter I finals' })).closest(
      '[data-home]',
    ) as HTMLElement;
    expect(within(card).getByText('all posted')).toBeTruthy();
    expect(within(card).getByText('A bit worse than in Quarter IV last year')).toBeTruthy();
    expect(within(card).getByText('All as they came out.')).toBeTruthy();
    expect(within(card).queryByText('May get worse')).toBeNull();
    expect(card.querySelectorAll('.bg-forecast')).toHaveLength(0);
    expect(screen.getByText('3 school days left · finals posted')).toBeTruthy();
  });

  it('fewer than 8 marks: "too early to judge" with the term before, and the month tile alone', async () => {
    const home = HOME[milena.id]!;
    fakeApi({
      signedIn: true,
      home: { term: { ...(home.term as object), early: true, count: 5, verdict: null } },
    });
    render(<App at={`/s/${milena.id}`} />);
    const term = (await screen.findByText('Quarter I')).closest('[data-home]') as HTMLElement;
    expect(term.textContent).toContain('Only 5 marks so far, too early to judge.');
    expect(term.textContent).toContain('In Quarter IV last year the average was 8.0.');
    expect(within(term).queryByText('Quarter I average')).toBeNull();
    expect(within(term).getByText('Last month')).toBeTruthy();
  });

  it('"Show all" opens Attention with every row and the note', async () => {
    fakeApi({ signedIn: true });
    const user = userEvent.setup();
    render(<App at={`/s/${milena.id}`} />);
    await user.click(await screen.findByRole('button', { name: 'Show all · 7' }));
    expect(await screen.findByRole('heading', { name: 'Attention' })).toBeTruthy();
    const list = (await screen.findAllByText('Absent: Беларуская мова')).length;
    expect(list).toBe(4);
    expect(screen.getByText(/only in the current one/)).toBeTruthy();
  });

  const NEAR = [
    {
      subject: { id: 'sub-al', name: 'Алгебра', color: 'blue' },
      target: 8,
      average: 7.3,
      need: 7.5,
      plan: { value: 9, count: 1 },
    },
    {
      subject: { id: 'sub-ph', name: 'Физика', color: null },
      target: 8,
      average: 7.1,
      need: 7.5,
      plan: { value: 10, count: 2 },
    },
  ];

  it('a student gets "Close to the goal" after Attention; a tap opens the subject', async () => {
    useDevice.setState({ pick: { id: milena.id, lastActive: Date.now() }, alwaysLast: false });
    fakeApi({ signedIn: true, role: 'student', home: { nearGoals: NEAR } });
    render(<App at={`/s/${milena.id}`} />);
    const card = (await screen.findByRole('heading', { name: 'Close to a final of 8' })).closest('section')!;
    expect(card.textContent).toContain('Алгебра 7.3 → 7.5: 1 × 9 more');
    expect(card.textContent).toContain('Физика 7.1 → 7.5: 2 × 10 more');
    await userEvent.setup().click(within(card).getByText('Алгебра'));
    expect(await screen.findByRole('heading', { name: 'Алгебра' })).toBeTruthy();
  });

  it('a parent never sees it, the same answer notwithstanding', async () => {
    fakeApi({ signedIn: true, home: { nearGoals: NEAR } });
    render(<App at={`/s/${milena.id}`} />);
    expect(await screen.findByText('Now · lesson 3')).toBeTruthy();
    expect(screen.queryByText('Close to a final of 8')).toBeNull();
  });
});
