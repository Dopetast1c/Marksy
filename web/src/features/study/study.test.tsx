import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../app/App';
import { initI18n } from '../../i18n';
import { useDevice, usePeriod, useScheduleView, useStudyFilter } from '../../state/store';
import { fakeApi, KIDS } from '../../test/fake-api';

beforeAll(() => {
  initI18n('en');
});
beforeEach(() => {
  useDevice.setState({ pick: null, alwaysLast: false });
  useScheduleView.setState({ kind: 'day', day: null, week: 0 });
  usePeriod.setState({ kind: 'week', offset: 0 });
  useStudyFilter.setState({ onlyTimer: false });
});

const [milena] = KIDS as [(typeof KIDS)[number]];
// the fixtures' clock: Wednesday 21 October 2026, 19:12 at the school (test/setup.ts)

describe('Study (design.md 5.8, 6.7)', () => {
  it('the period’s time: tiles with "was", by subject, by day with the estimate and the batch; time only', async () => {
    fakeApi({ signedIn: true });
    render(<App at={`/s/${milena.id}/study`} />);
    expect(await screen.findByText('2 h 5 min')).toBeTruthy();
    expect(screen.getByText('was 1 h')).toBeTruthy();
    // per school day: 125 min over 3 days, the week before 60 min over 5
    expect(screen.getByText('42 min')).toBeTruthy();
    expect(screen.getByText('was 12 min')).toBeTruthy();
    // by subject: the estimate keeps its ≈
    expect(screen.getByText('1 h 35 min')).toBeTruthy();
    expect(screen.getAllByText(/≈ 30 min/).length).toBeGreaterThan(0);
    // by day: the timer for tomorrow's lesson, the estimate from the ticks, the batch without time
    expect(screen.getByText('for the lesson, tomorrow')).toBeTruthy();
    expect(screen.getByText('from the “ready” ticks')).toBeTruthy();
    expect(screen.getByText('3 “ready” ticks in 1 min')).toBeTruthy();
    expect(screen.getAllByText('time not counted').length).toBeGreaterThan(0);
    // never next to marks: no average anywhere on the screen
    expect(screen.queryByText(/average/i)).toBeNull();
  });

  it('"Timer only" in the panel leaves the estimates out and counts as a filter', async () => {
    const api = fakeApi({ signedIn: true });
    const user = userEvent.setup();
    render(<App at={`/s/${milena.id}/study`} />);
    await screen.findByText('2 h 5 min');
    await user.click(screen.getByRole('button', { name: 'Period and filters' }));
    const panel = screen.getByRole('dialog', { name: 'Period and filters' });
    await user.click(within(panel).getByRole('button', { name: 'Timer only' }));
    await user.click(within(panel).getByRole('button', { name: 'Done' }));
    // the total and the one subject left are the timer's 1 h 35 min
    expect((await screen.findAllByText('1 h 35 min')).length).toBe(2);
    expect(screen.queryByText('from the “ready” ticks')).toBeNull();
    expect(screen.getByRole('button', { name: 'Period and filters, filters on: 1' })).toBeTruthy();
    expect(api.urls.some((u) => u.includes('/study?') && u.includes('onlyTimer=true'))).toBe(true);
  });

  it('the timer from Home: the two-step sheet, the bar on every screen, pause and finish', async () => {
    const api = fakeApi({ signedIn: true });
    const user = userEvent.setup();
    render(<App at={`/s/${milena.id}`} />);
    const card = (await screen.findByText('Study today')).parentElement!.parentElement!;
    expect(within(card).getByText('25 min')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Study' }));
    const sheet = screen.getByRole('dialog', { name: 'Study' });
    // "Soon": the next school day's lessons; then every subject with its next lesson
    expect(within(sheet).getByText('Алгебра · Tomorrow, lesson 2')).toBeTruthy();
    expect(within(sheet).getByText('next lesson: fri, 23 oct')).toBeTruthy();
    expect(within(sheet).getByText('no lessons ahead')).toBeTruthy();
    await user.click(within(sheet).getByText('Физика'));
    const step = screen.getByRole('dialog', { name: 'Физика' });
    expect(within(step).getByText('Tomorrow, lesson 4')).toBeTruthy();
    await user.click(within(step).getByText('Review, no lesson'));
    expect(api.bodies['POST /api/students/kid-milena/study/start']).toEqual({ subjectId: 'sub-l4' });

    const bar = await screen.findByRole('status', { name: 'Study session' });
    expect(within(bar).getByText('Физика')).toBeTruthy();
    expect(within(bar).getByText('review')).toBeTruthy();
    expect(within(bar).getByText('12:34')).toBeTruthy();
    // while it runs, Home offers to finish it
    expect(screen.getByRole('button', { name: 'Finish · Физика' })).toBeTruthy();
    await user.click(within(bar).getByRole('button', { name: 'Pause' }));
    expect(await within(bar).findByText('review · paused')).toBeTruthy();
    await user.click(within(bar).getByRole('button', { name: 'Finish the session' }));
    expect(api.calls).toContain('POST /api/students/kid-milena/study/stop');
    expect(screen.queryByRole('status', { name: 'Study session' })).toBeNull();
  });

  it('the lesson menu starts the timer for the lesson and then finishes it; "ready" stays its own tap', async () => {
    const api = fakeApi({ signedIn: true });
    const user = userEvent.setup();
    render(<App at={`/s/${milena.id}/schedule?day=2026-10-22`} />);
    await screen.findByText('From lesson 2, at 09:25');
    const menu = () => screen.getAllByRole('button', { name: 'Lesson actions' })[0]!;
    await user.click(menu());
    await user.click(within(screen.getByRole('dialog')).getByText('Study'));
    expect(api.bodies['POST /api/students/kid-milena/study/start']).toEqual({ lessonId: 'l2' });
    const bar = await screen.findByRole('status', { name: 'Study session' });
    expect(within(bar).getByText('for the lesson, tomorrow')).toBeTruthy();

    await user.click(menu());
    const sheet = screen.getByRole('dialog');
    const titles = within(sheet)
      .getAllByRole('button')
      .map((b) => b.querySelector('b')?.textContent);
    expect(titles).toEqual(['Finish the session', 'Mark as ready', 'Lesson won’t take place']);
    expect(within(sheet).getByText('12:34 so far · the time is recorded, “ready” is a separate tap')).toBeTruthy();
    await user.click(within(sheet).getByText('Finish the session'));
    expect(api.calls).toContain('POST /api/students/kid-milena/study/stop');
    expect(api.calls).not.toContain('PUT /api/students/kid-milena/lessons/l2/prep');
  });

  it('the subject screen ends with its own Study card for the period', async () => {
    fakeApi({ signedIn: true });
    render(<App at={`/s/${milena.id}/subjects/sub-l2`} />);
    const all = await screen.findByRole('button', { name: 'All sessions' });
    const card = all.parentElement!;
    expect(within(card).getByText('1 h 35 min')).toBeTruthy();
    expect(within(card).getByText('for the lesson, tomorrow')).toBeTruthy();
    expect(within(card).queryByText(/≈/)).toBeNull();
  });
});
