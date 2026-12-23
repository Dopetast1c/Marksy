import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../app/App';
import { initI18n } from '../../i18n';
import { useDevice, useMarkFilter, useMarksLevel, usePeriod, useSubjectsPeriod } from '../../state/store';
import { fakeApi, KIDS, SUMMARY } from '../../test/fake-api';

beforeAll(() => {
  initI18n('en');
});
beforeEach(() => {
  usePeriod.setState({ kind: 'week', offset: 0 });
  useSubjectsPeriod.setState({ kind: 'term', offset: 0 });
  useMarkFilter.setState({ comments: false, tags: [], tagMode: 'any' });
  useMarksLevel.setState({ level: null });
});

const [milena, mark] = KIDS as [(typeof KIDS)[number], (typeof KIDS)[number]];

describe('Marks', () => {
  it('days newest first: marks, the absence, the comment, the correction; the finals card; no empty slots', async () => {
    fakeApi({ signedIn: true });
    render(<App at={`/s/${milena.id}/marks`} />);
    expect(await screen.findByText('Квадратные уравнения')).toBeTruthy();
    // the finals entry row while the term runs
    expect(screen.getByText('by quarter and year · Quarter I is on, finals after 31 Oct')).toBeTruthy();
    // a work type only when the diary set one: no "·" before the topic, no placeholder
    expect(screen.getByText('Test')).toBeTruthy();
    expect(screen.queryByText(/^ · |· $/)).toBeNull();
    // the mark with a comment carries the comment icon
    expect(screen.getByText('Не решены задачи 2 и 3')).toBeTruthy();
    // the absence: the diary's own code (the fixture's, fictional data) in a dashed frame, "absent" (marks.absence);
    // the teacher's comment in quotes; a correction
    expect(screen.getByText('н')).toBeTruthy();
    expect(screen.getByText('absent')).toBeTruthy();
    expect(screen.getByText('“Нет домашнего задания”')).toBeTruthy();
    expect(screen.getByText('corrected, was 6')).toBeTruthy();
    // in a day the marks come first, then the absence, then the comment
    const day = screen.getByText('Квадратные уравнения').closest('section')!;
    const text = day.textContent!;
    expect(text.indexOf('Физика')).toBeLessThan(text.indexOf('absent'));
    expect(text.indexOf('absent')).toBeLessThan(text.indexOf('Нет домашнего задания'));
    // the finals card: one card, how many differ, never in the averages
    expect(screen.getByText('Quarter I finals')).toBeTruthy();
    expect(
      screen.getByText('1 subject · 1 final differs from the rounded average · finals are not part of the averages'),
    ).toBeTruthy();
    // the mark of a day without a work type or topic has a single line
    const geometry = screen.getByText('Геометрия').closest('button')!;
    expect(within(geometry).getAllByText(/./).length).toBeLessThanOrEqual(2);
    // "All finals" (finals.all) opens Finals
    await userEvent.click(screen.getByRole('button', { name: 'All finals' }));
    expect(await screen.findByRole('heading', { name: 'Finals' })).toBeTruthy();
  });

  it('"Only the teacher’s comments" in the sheet asks for them, counts on the button and is reset', async () => {
    const api = fakeApi({ signedIn: true });
    const user = userEvent.setup();
    render(<App at={`/s/${milena.id}/marks`} />);
    await screen.findByText('Квадратные уравнения');
    await user.click(screen.getByRole('button', { name: 'Period and filters' }));
    const sheet = await screen.findByRole('dialog', { name: 'Period and filters' });
    await user.click(within(sheet).getByRole('switch', { name: 'Only the teacher’s comments' }));
    await waitFor(() => expect(api.urls.some((u) => u.includes('/marks?') && u.includes('comments=only'))).toBe(true));
    // the main button says what the list now shows
    await user.click(within(sheet).getByRole('button', { name: 'Show the comments' }));
    // the badge counts the filters on, and the button's name says so
    expect(await screen.findByRole('button', { name: 'Period and filters, filters on: 1' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Period and filters, filters on: 1' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Reset' }));
    expect(screen.getByRole('switch', { name: 'Only the teacher’s comments' }).getAttribute('aria-checked')).toBe(
      'false',
    );
    expect(screen.getByRole('button', { name: 'Period and filters' })).toBeTruthy();
  });

  it('the shared filter never strands a child without comments: no row, all marks asked for', async () => {
    useMarkFilter.setState({ comments: true });
    // a family without tags: nothing but All would be left
    const api = fakeApi({ signedIn: true, tags: [] });
    render(<App at={`/s/${mark.id}/marks`} />);
    expect(await screen.findByText('This class gets no marks.')).toBeTruthy();
    // nothing to filter: the bar's button is the period only (bar.buttonPeriod)
    expect(screen.getByRole('button', { name: 'Period' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /filters/ })).toBeNull();
    expect(api.urls.find((u) => u.includes('/marks?'))).toContain('comments=all');
  });
});

describe('Marks, the summary card (design.md 5.3, D69)', () => {
  const card = () => screen.findByRole('region', { name: 'Summary of the period' });

  it('the average and its verdict against last week, two bars by level, the shift by share', async () => {
    fakeApi({ signedIn: true });
    render(<App at={`/s/${milena.id}/marks`} />);
    const c = await card();
    expect(within(c).getByText('7.4')).toBeTruthy();
    expect(within(c).getByText('a bit worse')).toBeTruthy();
    expect(within(c).getByText('8.2').parentElement!.textContent).toBe('was 8.2');
    // this week's bar names its parts, best first; last week's bar is a picture
    expect(within(c).getByText('this week')).toBeTruthy();
    expect(within(c).getByText('last week')).toBeTruthy();
    const parts = within(c)
      .getAllByRole('button', { pressed: false })
      .map((b) => b.getAttribute('aria-label'));
    expect(parts).toEqual(['Only excellent: 3', 'Only good: 2', 'Only average: 2', 'Only low: 1']);
    expect(within(c).getByText('Fewer excellent marks, more low and average ones.')).toBeTruthy();
    expect(within(c).getByText('Tap a colour to show only those marks')).toBeTruthy();
  });

  it('each kind compares with the one before of its kind, by its own words', async () => {
    usePeriod.setState({ kind: 'term', offset: 0 });
    const api = fakeApi({
      signedIn: true,
      marksSummary: { ...SUMMARY, prevPeriod: null, prev: null, verdict: null, shift: null },
    });
    render(<App at={`/s/${milena.id}/marks`} />);
    const c = await card();
    expect(within(c).getByText('this quarter')).toBeTruthy();
    expect(within(c).getByText('nothing to compare with')).toBeTruthy();
    expect(within(c).queryByText('last quarter')).toBeNull();
    expect(api.urls.some((u) => u.includes('/marks/summary?') && u.includes('period=term'))).toBe(true);
  });

  it('a level from the bar filters the feed, counts on the button, and is cleared by the bar, "Show all" and Reset', async () => {
    const api = fakeApi({ signedIn: true });
    const user = userEvent.setup();
    render(<App at={`/s/${milena.id}/marks`} />);
    const c = await card();
    await user.click(within(c).getByRole('button', { name: 'Only good: 2' }));
    await waitFor(() => expect(api.urls.some((u) => u.includes('/marks?') && u.includes('level=good'))).toBe(true));
    expect(within(c).getByRole('button', { name: 'Only good: 2', pressed: true })).toBeTruthy();
    expect(within(c).getByText(/^Showing only good marks \(\d+–\d+\)$/)).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Period and filters, filters on: 1' })).toBeTruthy();
    // the card never counts the level: its own request has none
    expect(api.urls.filter((u) => u.includes('/marks/summary?')).every((u) => !u.includes('level='))).toBe(true);
    // the same part again
    await user.click(within(c).getByRole('button', { name: 'Only good: 2' }));
    expect(await screen.findByRole('button', { name: 'Period and filters' })).toBeTruthy();
    // "Show all"
    await user.click(within(c).getByRole('button', { name: 'Only low: 1' }));
    await user.click(within(c).getByRole('button', { name: 'Show all' }));
    expect(useMarksLevel.getState().level).toBeNull();
    // Reset in the panel
    await user.click(within(c).getByRole('button', { name: 'Only low: 1' }));
    await user.click(screen.getByRole('button', { name: 'Period and filters, filters on: 1' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Reset' }));
    expect(useMarksLevel.getState().level).toBeNull();
  });

  it('the level is Marks’ own: Subjects and the subject screen never send it', async () => {
    const api = fakeApi({ signedIn: true });
    const user = userEvent.setup();
    render(<App at={`/s/${milena.id}/marks`} />);
    await user.click(within(await card()).getByRole('button', { name: 'Only good: 2' }));
    await user.click(
      within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('link', { name: 'Subjects' }),
    );
    await screen.findByText('Алгебра');
    // the shared filter has nothing on: the button counts nothing there
    expect(screen.getByRole('button', { name: 'Period and filters' })).toBeTruthy();
    await user.click(screen.getByText('Алгебра').closest('button')!);
    await screen.findByRole('heading', { name: 'Алгебра' });
    const others = api.urls.filter((u) => u.includes('/subjects'));
    expect(others.length).toBeGreaterThan(0);
    expect(others.every((u) => !u.includes('level='))).toBe(true);
    // back on Marks it is still picked
    await user.click(within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('link', { name: 'Marks' }));
    expect(await screen.findByRole('button', { name: 'Period and filters, filters on: 1' })).toBeTruthy();
  });

  it('tags narrow the card and say so; "Only the teacher’s comments" hides it; a child without marks has none', async () => {
    useMarkFilter.setState({ tags: ['tag-test'] });
    const api = fakeApi({ signedIn: true });
    const { unmount } = render(<App at={`/s/${milena.id}/marks`} />);
    expect(await card()).toBeTruthy();
    expect(screen.getByText('Average · filtered')).toBeTruthy();
    expect(api.urls.some((u) => u.includes('/marks/summary?') && u.includes('tags=tag-test'))).toBe(true);
    unmount();

    useMarkFilter.setState({ tags: [], comments: true });
    fakeApi({ signedIn: true });
    const second = render(<App at={`/s/${milena.id}/marks`} />);
    expect(await screen.findByText('“Нет домашнего задания”')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Summary of the period' })).toBeNull();
    second.unmount();

    useMarkFilter.setState({ comments: false });
    fakeApi({ signedIn: true });
    render(<App at={`/s/${mark.id}/marks`} />);
    expect(await screen.findByText('This class gets no marks.')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Summary of the period' })).toBeNull();
  });

  it('simple mode has neither the card nor a level (design.md 5.7)', async () => {
    useMarksLevel.setState({ level: 'good' });
    const api = fakeApi({ signedIn: true, role: 'student', uiMode: 'simple' });
    render(<App at={`/s/${milena.id}/marks`} />);
    expect(await screen.findAllByText('Алгебра')).not.toHaveLength(0);
    expect(screen.queryByRole('region', { name: 'Summary of the period' })).toBeNull();
    expect(api.urls.filter((u) => u.includes('/marks?')).every((u) => !u.includes('level='))).toBe(true);
  });

  it('a scale where lower is better: the arrow follows the number, the colour and the word what it means', async () => {
    fakeApi({
      signedIn: true,
      marksSummary: {
        ...SUMMARY,
        average: 2.1,
        prev: { ...SUMMARY.prev, average: 2.8 },
        verdict: { tone: 'better', arrow: 'down', slight: false },
      },
    });
    render(<App at={`/s/${milena.id}/marks`} />);
    const c = await card();
    const badge = within(c).getByText('better');
    expect(badge.className).toContain('bg-band-good-bg');
    expect(badge.querySelector('path')!.getAttribute('d')).toBe('M12 5v14M6 13l6 6 6-6');
  });
});

describe('Marks, the next page', () => {
  it('comes by itself when the end of the list is near', async () => {
    // a browser that reports the end of the list as near at once
    class Near {
      constructor(private cb: (e: { isIntersecting: boolean }[]) => void) {}
      observe() {
        this.cb([{ isIntersecting: true }]);
      }
      disconnect() {}
    }
    vi.stubGlobal('IntersectionObserver', Near);
    const api = fakeApi({ signedIn: true, feedPages: true });
    render(<App at={`/s/${milena.id}/marks`} />);
    expect(await screen.findByText('Monday')).toBeTruthy();
    expect(api.urls.some((u) => u.includes('/marks?') && u.includes('cursor=100'))).toBe(true);
    vi.unstubAllGlobals();
  });

  it('or with "Show more" (marks.more) where the browser cannot tell', async () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    fakeApi({ signedIn: true, feedPages: true });
    render(<App at={`/s/${milena.id}/marks`} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Show more' }));
    expect(await screen.findByText('Monday')).toBeTruthy();
    vi.unstubAllGlobals();
  });
});

describe('Finals', () => {
  it('Quarters: the legend first, a framed final, an italic running average, last year under the subject', async () => {
    fakeApi({ signedIn: true });
    render(<App at={`/s/${milena.id}/finals`} />);
    expect(await screen.findByText('2026/27 · 7 «Г»')).toBeTruthy();
    expect(screen.getByText('Quarter I is on, finals after 31 Oct')).toBeTruthy();
    expect(screen.getByText(/^A whole number in a frame is the final/)).toBeTruthy();
    expect(screen.getByText('final 2025/26: 7')).toBeTruthy();
    expect(screen.getByText('new subject')).toBeTruthy();
    // the teacher's final is a chip; the year until it is posted is a calculation in italics
    const algebra = screen.getByText('Алгебра').closest('button')!;
    expect(within(algebra).getByText('8').className).toContain('font-extrabold');
    expect(within(algebra).getByText('8.0').className).toContain('italic');
    const geometry = screen.getByText('Геометрия').closest('button')!;
    // a term without its final: the final its average rounds to, marked as a forecast; the year on it, too (6.2)
    expect(within(geometry).getByText('≈6').parentElement!.className).toContain('italic');
    expect(within(geometry).getByText('forecast 6, average 6.4')).toBeTruthy();
    expect(within(geometry).getByText('≈6.0')).toBeTruthy();
    expect(within(geometry).getByText('forecast 6.0')).toBeTruthy();
    expect(within(geometry).getAllByText('–').length).toBe(1);
  });

  it('Years: a subject not taught this year, a new one, the arrow against last year', async () => {
    fakeApi({ signedIn: true });
    render(<App at={`/s/${milena.id}/finals`} />);
    await screen.findByText('Алгебра');
    await userEvent.click(screen.getByRole('button', { name: 'Years' }));
    expect(await screen.findByText('not this year')).toBeTruthy();
    expect(screen.getByText('new subject')).toBeTruthy();
    expect(screen.getByText('2025/26')).toBeTruthy();
    expect(screen.getByText('better')).toBeTruthy();
  });

  it('Years: a past year typed in from the report card, marked "entered by hand", saved as a whole', async () => {
    const api = fakeApi({ signedIn: true });
    const user = userEvent.setup();
    render(<App at={`/s/${milena.id}/finals?mode=years`} />);
    expect(await screen.findByText(/The pen sign marks finals entered by hand/)).toBeTruthy();
    expect(screen.getAllByText('entered by hand').length).toBe(2);
    await user.click(screen.getByRole('button', { name: 'Enter last year’s finals' }));
    const sheet = await screen.findByRole('dialog', { name: 'Finals of a past year' });
    // the diary's own year is not offered, only as many years back as Years shows; the year typed in opens with its
    // values
    const years = within(sheet).getByRole('group', { name: 'School year' });
    expect(
      within(years)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['2025/26', '2024/25']);
    // a subject opens the scale's values under it: no native select (D32)
    expect(within(sheet).queryByRole('combobox')).toBeNull();
    const pick = async (subject: string, value: string) => {
      await user.click(within(sheet).getByRole('button', { name: new RegExp(`^${subject}`) }));
      await user.click(
        within(within(sheet).getByRole('group', { name: subject })).getByRole('button', { name: value }),
      );
    };
    await user.click(within(sheet).getByRole('button', { name: /^Алгебра/ }));
    expect(
      within(within(sheet).getByRole('group', { name: 'Алгебра' })).getByRole('button', { pressed: true }).textContent,
    ).toBe('7');
    await user.click(within(sheet).getByRole('button', { name: /^Алгебра/ }));
    await pick('Геометрия', '9');
    await pick('Природоведение', '—');
    await user.click(within(sheet).getByRole('button', { name: 'Save' }));
    expect(api.bodies['PUT /api/students/kid-milena/final-marks']).toEqual({
      startYear: 2025,
      marks: [
        { subjectName: 'Алгебра', raw: '7' },
        { subjectName: 'Геометрия', raw: '9' },
      ],
    });
  });

  it('a student sees the years but types nothing in', async () => {
    useDevice.setState({ pick: { id: milena.id, lastActive: Date.now() }, alwaysLast: false });
    fakeApi({ signedIn: true, role: 'student' });
    render(<App at={`/s/${milena.id}/finals?mode=years`} />);
    expect(await screen.findByText('not this year')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Enter last year’s finals' })).toBeNull();
  });
});
