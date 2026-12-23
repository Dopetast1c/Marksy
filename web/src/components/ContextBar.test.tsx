import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../app/App';
import { initI18n } from '../i18n';
import { useDevice, useMarkFilter, usePeriod } from '../state/store';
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
    // Subjects says what "was" refers to
    expect(await screen.findByText('was: last week')).toBeTruthy();
    await user.click(await screen.findByRole('button', { name: 'Period and filters' }));
    const sheet = await screen.findByRole('dialog', { name: 'Period and filters' });
    await user.click(within(sheet).getByRole('button', { name: 'This trimester' }));
    expect(await chip('This trimester, Trimester I')).toBeTruthy();
    expect(within(sheet).getByRole('button', { name: 'Trimester', pressed: true })).toBeTruthy();
    expect(within(sheet).getAllByRole('button', { name: /Trimester III/ }).length).toBeGreaterThan(0);
    expect(screen.getByText('nothing to compare with')).toBeTruthy();
  });

  it('a Sunday-first person gets other weeks from the same data, and a calendar that starts on Sunday', async () => {
    fakeApi({ signedIn: true, weekStart: 0 });
    const user = userEvent.setup();
    render(<App at={`/s/${milena.id}`} />);
    await user.click(await screen.findByRole('button', { name: 'Period: This week, 18–24 Oct' }));
    const sheet = await screen.findByRole('dialog', { name: 'Period' });
    expect(within(sheet).getByRole('button', { name: 'Week 18–24 Oct', pressed: true })).toBeTruthy();
    expect(within(sheet).getAllByText(/^(Sun|Mon)$/)[0]!.textContent).toBe('Sun');
  });
});
