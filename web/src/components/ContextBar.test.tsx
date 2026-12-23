import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../app/App';
import { initI18n } from '../i18n';
import { useDevice, useMarkFilter, usePeriod, useSubjectsPeriod } from '../state/store';
import { fakeApi, KIDS } from '../test/fake-api';

// The period and filters bar and its sheet (docs/design.md 5.0, ux-principles D66), on the screens that use the shared
// period: the words near and far, the way back to now, the bounds, the sheet's presets, pictures and reset. Timetable's
// own variant is in schedule.test.tsx, the filters themselves in marks.test.tsx and tags.test.tsx.

beforeAll(() => {
  initI18n('en');
});
beforeEach(() => {
  useDevice.setState({ pick: null, alwaysLast: false });
  usePeriod.setState({ kind: 'week', offset: 0 });
  useSubjectsPeriod.setState({ kind: 'term', offset: 0 });
  useMarkFilter.setState({ comments: false, tags: [], tagMode: 'any' });
});

const [milena] = KIDS as [(typeof KIDS)[number]];
const chip = (name: string) => screen.findByRole('button', { name: `Period and filters: ${name}` });

describe('the period bar', () => {
  it('says where the period is from now, steps within its bounds and comes back with the dated glyph', async () => {
    fakeApi({ signedIn: true });
    const user = userEvent.setup();
    render(<App at={`/s/${milena.id}/marks`} />);
    expect(await chip('This week, 19–25 Oct')).toBeTruthy();
    // now: nothing newer, no way back to show
    expect(screen.getByRole('button', { name: 'Later' }).hasAttribute('disabled')).toBe(true);
    expect(screen.queryByRole('button', { name: 'Back to this week' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Earlier' }));
    expect(await chip('Last week, 12–18 Oct')).toBeTruthy();
    const back = screen.getByRole('button', { name: 'Back to this week' });
    // the glyph shows today's date and sits before the arrows, which never move
    expect(back.textContent).toContain('21');
    const row = back.parentElement!;
    const buttons = within(row).getAllByRole('button');
    expect(buttons.indexOf(back)).toBe(buttons.indexOf(screen.getByRole('button', { name: 'Earlier' })) - 1);
    await user.click(screen.getByRole('button', { name: 'Earlier' }));
    expect(await chip('2 weeks ago, 5–11 Oct')).toBeTruthy();
    // the oldest week the child has: nothing earlier
    expect(screen.getByRole('button', { name: 'Earlier' }).hasAttribute('disabled')).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Back to this week' }));
    expect(await chip('This week, 19–25 Oct')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Back to this week' })).toBeNull();
  });

  it('the sheet: presets, a week from the calendar, the months, the terms, the year, and Reset', async () => {
    fakeApi({ signedIn: true });
    const user = userEvent.setup();
    render(<App at={`/s/${milena.id}/marks`} />);
    await user.click(await screen.findByRole('button', { name: 'Period and filters' }));
    const sheet = await screen.findByRole('dialog', { name: 'Period and filters' });
    const presets = ['This week', 'Last week', 'This month', 'This quarter', 'Whole year'];
    for (const name of presets) expect(within(sheet).getByRole('button', { name })).toBeTruthy();
    expect(within(sheet).getByRole('button', { name: 'This week', pressed: true })).toBeTruthy();
    // the screen behind follows as you tap
    await user.click(within(sheet).getByRole('button', { name: 'Last week' }));
    expect(await chip('Last week, 12–18 Oct')).toBeTruthy();

    // Week: the month in rows, a dot per mark, only the child's weeks can be picked; the months go back to September
    expect(within(sheet).getByRole('button', { name: 'Week 12–18 Oct', pressed: true })).toBeTruthy();
    expect(within(sheet).getByRole('button', { name: 'Week 28 Sep – 4 Oct' }).hasAttribute('disabled')).toBe(true);
    expect(within(sheet).getByText('mark of the day')).toBeTruthy();
    expect(within(sheet).getByRole('button', { name: 'Next month' }).hasAttribute('disabled')).toBe(true);
    expect(within(sheet).getByRole('button', { name: 'Previous month' }).hasAttribute('disabled')).toBe(false);
    await user.click(within(sheet).getByRole('button', { name: 'Week 5–11 Oct' }));
    expect(await chip('2 weeks ago, 5–11 Oct')).toBeTruthy();

    // Quarter: the school's terms, the running one and those ahead
    await user.click(within(sheet).getByRole('button', { name: 'Quarter' }));
    expect(await chip('This quarter, Quarter I')).toBeTruthy();
    const second = within(sheet).getAllByRole('button', { name: /Quarter II/ });
    expect(second.every((b) => b.hasAttribute('disabled'))).toBe(true);
    expect(within(sheet).getByText('in progress')).toBeTruthy();
    expect(within(sheet).getAllByText(/ahead/).length).toBe(3);

    // Year: the school years as rows
    await user.click(within(sheet).getByRole('button', { name: 'Year' }));
    expect(await chip('This school year, 2026/27')).toBeTruthy();

    // Reset: the filters off and the period back to this week
    await user.click(within(sheet).getByRole('switch', { name: 'Only the teacher’s comments' }));
    await user.click(within(sheet).getByRole('button', { name: 'Reset' }));
    expect(await chip('This week, 19–25 Oct')).toBeTruthy();
    expect(
      within(sheet).getByRole('switch', { name: 'Only the teacher’s comments' }).getAttribute('aria-checked'),
    ).toBe('false');
  });

  it('a school without terms: no term kind and no term preset', async () => {
    fakeApi({ signedIn: true, terms: 'none' });
    const user = userEvent.setup();
    render(<App at={`/s/${milena.id}/subjects`} />);
    // Subjects starts on the school year where there are no terms (D69)
    expect(await chip('This school year, 2026/27')).toBeTruthy();
    await user.click(await screen.findByRole('button', { name: 'Period and filters' }));
    const sheet = await screen.findByRole('dialog', { name: 'Period and filters' });
    expect(within(sheet).getByRole('button', { name: 'Month' })).toBeTruthy();
    expect(within(sheet).queryByRole('button', { name: /Quarter|Term/ })).toBeNull();
    expect(within(sheet).queryByRole('button', { name: /^This (quarter|term)$/ })).toBeNull();
    expect(within(sheet).getByRole('button', { name: 'Whole year' })).toBeTruthy();
  });

  it('a trimester school: the term words follow the school’s kind everywhere', async () => {
    fakeApi({ signedIn: true, terms: 'trimester' });
    const user = userEvent.setup();
    render(<App at={`/s/${milena.id}/subjects`} />);
    // Subjects starts on the current term; the first one has nothing before it here
    expect(await chip('This trimester, Trimester I')).toBeTruthy();
    expect(screen.getByText('nothing to compare with')).toBeTruthy();
    await user.click(await screen.findByRole('button', { name: 'Period and filters' }));
    const sheet = await screen.findByRole('dialog', { name: 'Period and filters' });
    expect(within(sheet).getByRole('button', { name: 'Trimester', pressed: true })).toBeTruthy();
    expect(within(sheet).getAllByRole('button', { name: /Trimester III/ }).length).toBeGreaterThan(0);
    // Subjects says what "was" refers to
    await user.click(within(sheet).getByRole('button', { name: 'This week' }));
    expect(await screen.findByText('was: last week')).toBeTruthy();
  });

  it('the first term compares with last year’s last term when Marksy has it (D69)', async () => {
    fakeApi({ signedIn: true, lastYearTerm: true });
    render(<App at={`/s/${milena.id}/subjects`} />);
    expect(await chip('This quarter, Quarter I')).toBeTruthy();
    expect(await screen.findByText('was: in Quarter IV last year')).toBeTruthy();
  });

  it('the panel is a full-screen modal: focus goes in and stays, ×, Esc and back close it, focus comes back', async () => {
    fakeApi({ signedIn: true });
    const user = userEvent.setup();
    render(<App at={`/s/${milena.id}/marks`} />);
    const opener = await screen.findByRole('button', { name: 'Period and filters' });
    const open = async () => {
      await user.click(opener);
      const panel = await screen.findByRole('dialog', { name: 'Period and filters' });
      expect(panel.contains(document.activeElement)).toBe(true);
      return panel;
    };
    const closed = async () => {
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(document.activeElement).toBe(opener);
      // the panel's history entry is taken back: the next back leaves the screen, not a closed panel
      await waitFor(() => expect(window.history.state?.marksyPanel).toBeFalsy());
    };

    const panel = await open();
    expect(panel.getAttribute('aria-modal')).toBe('true');
    // the header: the title and the round ×, before everything else
    const header = within(panel).getByText('Period and filters', { selector: 'b' }).parentElement!;
    expect(within(header).getByRole('button', { name: 'Close' })).toBeTruthy();
    expect(
      header.compareDocumentPosition(within(panel).getByText('Quick')) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // Tab goes round inside the panel, both ways
    for (let i = 0; i < 30; i++) {
      await user.tab();
      expect(panel.contains(document.activeElement)).toBe(true);
    }
    await user.tab({ shift: true });
    expect(panel.contains(document.activeElement)).toBe(true);
    await user.click(within(panel).getByRole('button', { name: 'Close' }));
    await closed();

    await open();
    await user.keyboard('{Escape}');
    await closed();

    // the system back gesture closes the panel and stays on the screen
    await open();
    expect(window.history.state?.marksyPanel).toBe(true);
    window.history.back();
    await closed();
    expect(screen.getByRole('heading', { name: 'Marks' })).toBeTruthy();
  });

  it('the footer comes last and is pushed to the bottom even when the content is short', async () => {
    fakeApi({ signedIn: true });
    const user = userEvent.setup();
    render(<App at={`/s/${milena.id}/events`} />);
    await user.click(await screen.findByRole('button', { name: /^Period: / }));
    const panel = await screen.findByRole('dialog', { name: 'Period' });
    // Year is the shortest picture; Attention has no filters, so no Reset
    await user.click(within(panel).getByRole('button', { name: 'Year' }));
    const footer = panel.querySelector<HTMLElement>('[data-panel-footer]')!;
    expect(within(footer).queryByRole('button', { name: 'Reset' })).toBeNull();
    expect(within(footer).getByRole('button', { name: 'Done' })).toBeTruthy();
    // the layout that keeps it there (jsdom has no boxes; smoke:ui measures it): a column that fills the panel, the
    // footer last in it with an auto top margin and sticky to the bottom
    const column = footer.parentElement!;
    expect(column.lastElementChild).toBe(footer);
    expect(footer.className).toMatch(/\bmt-auto\b/);
    expect(footer.className).toMatch(/\bsticky\b/);
    expect(footer.className).toMatch(/\bbottom-0\b/);
    for (let el: HTMLElement | null = column; el && el !== panel; el = el.parentElement)
      expect(el.className).toMatch(/\bflex-1\b/);
    expect(panel.className).toMatch(/\bh-full\b/);
  });

  it('day numbers sit in round cells, today a ring inside its own', async () => {
    fakeApi({ signedIn: true });
    const user = userEvent.setup();
    render(<App at={`/s/${milena.id}/marks`} />);
    await user.click(await screen.findByRole('button', { name: 'Period and filters' }));
    const panel = await screen.findByRole('dialog', { name: 'Period and filters' });
    const numbers = [...panel.querySelectorAll<HTMLElement>('[data-day-number]')];
    expect(numbers.length).toBeGreaterThan(27);
    for (const n of numbers) expect(n.className).toMatch(/\bh-7\b.*\bmin-w-7\b.*\brounded-pill\b/);
    // today, 21 October, is in the selected week: the ring in the accent ink, inset
    const today = numbers.filter((n) => /inset_0_0_0_2px/.test(n.className));
    expect(today.map((n) => n.textContent)).toEqual(['21']);
  });

  it('a Sunday-first person gets other weeks from the same data, and a calendar that starts on Sunday', async () => {
    fakeApi({ signedIn: true, weekStart: 0 });
    const user = userEvent.setup();
    render(<App at={`/s/${milena.id}/events`} />);
    await user.click(await screen.findByRole('button', { name: 'Period: This week, 18–24 Oct' }));
    const sheet = await screen.findByRole('dialog', { name: 'Period' });
    expect(within(sheet).getByRole('button', { name: 'Week 18–24 Oct', pressed: true })).toBeTruthy();
    expect(within(sheet).getAllByText(/^(Sun|Mon)$/)[0]!.textContent).toBe('Sun');
  });
});
