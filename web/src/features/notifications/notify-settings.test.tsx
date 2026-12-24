import { getScale } from '@marksy/core';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../app/App';
import { i18n, initI18n } from '../../i18n';
import { clockTime, ruleSub, ruleTitle } from '../../lib/alert-rule';
import { useDevice } from '../../state/store';
import { fakeApi } from '../../test/fake-api';
import type { FakeState } from '../../test/fake-api';

beforeAll(() => {
  initI18n('en');
});
beforeEach(() => {
  useDevice.setState({ pick: null, alwaysLast: false });
});

type Rule = NonNullable<FakeState['alertRules']>[number];
const rule = (id: string, extra: Partial<Rule> = {}): Rule => ({
  id,
  studentId: 'kid-milena',
  presetKey: null,
  event: 'mark',
  condition: { dir: 'any' },
  subjects: [],
  when: 'now',
  enabled: true,
  ...extra,
});

describe('how a rule reads (design.md 11)', () => {
  const t = i18n.t.bind(i18n);
  it('in the child’s own scale: below where higher is better, worse where 1 is best', () => {
    const worse = { event: 'mark', condition: { dir: 'worse', value: 5 }, when: 'now', subjects: [] };
    expect(ruleTitle(t, worse, getScale('by-10'), 'en-GB')).toBe('A mark below 5');
    expect(ruleTitle(t, { ...worse, condition: { dir: 'worse', value: 4 } }, getScale('de-1-6'), 'en-GB')).toBe(
      'A mark worse than 4',
    );
    expect(ruleTitle(t, { ...worse, condition: { dir: 'band', band: 'top' } }, getScale('by-10'), 'en-GB')).toMatch(
      /^A mark of 9.10 \(excellent\)$/,
    );
    expect(ruleTitle(t, { ...worse, event: 'absence', condition: {} }, null, 'en-GB')).toBe('Absent from a lesson');
  });

  it('when it sends, for whom and how many subjects', () => {
    const evening = { event: 'comment', condition: {}, when: 'evening', subjects: ['s1', 's2'] };
    expect(ruleSub(t, evening, 'Milena', 'en-GB')).toBe(
      `in the evening at ${clockTime('19:00', 'en-GB')} · Milena · 2 subjects`,
    );
    expect(ruleSub(t, { ...evening, when: 'now', subjects: [] }, null, 'en-GB')).toBe('at once');
  });

  it('a tag rule: the family’s tags it names (a default rule by preset), and its moments for when', () => {
    const tags = [
      { id: 'tag-test', name: 'Test', presetKey: 'test' },
      { id: 'tag-poem', name: 'Poem', presetKey: 'poem' },
      { id: 'tag-own', name: 'Dictation', presetKey: null },
    ];
    const preset = {
      event: 'tag',
      condition: { presetKeys: ['test', 'poem'], moments: ['saturday', 'new', 'evening'] },
      when: 'now',
      subjects: [],
    };
    expect(ruleTitle(t, preset, null, 'en-GB', tags)).toBe('Tags: Test, Poem');
    expect(ruleSub(t, preset, 'Milena', 'en-GB')).toBe(
      'as soon as it appears, the evening before, in the weekend list of the week ahead · Milena',
    );
    const own = { ...preset, condition: { tags: ['tag-own'], moments: ['before'], daysBefore: 2 } };
    expect(ruleTitle(t, own, null, 'en-GB', tags)).toBe('Tags: Dictation');
    expect(ruleSub(t, own, null, 'en-GB')).toBe('2 days before');
    expect(ruleTitle(t, { ...own, condition: { tags: [], moments: ['new'] } }, null, 'en-GB', tags)).toBe(
      'Tags: none picked',
    );
  });

  it('an average rule: the step in the child’s numbers, the word in the scale’s direction, what it compares', () => {
    const fall = {
      event: 'average',
      condition: { dir: 'down', step: 0.5, period: 'week', minMarks: 2 },
      when: 'now',
      subjects: [],
    };
    expect(ruleTitle(t, fall, getScale('by-10'), 'en-GB')).toBe('A subject’s average fell by 0.5 or more');
    // where 1 is best, a fall in what it means is a rise in the number: the words say worse
    expect(ruleTitle(t, fall, getScale('de-1-6'), 'en-GB')).toBe('A subject’s average got worse by 0.5 or more');
    expect(ruleSub(t, fall, 'Milena', 'en-GB')).toBe(
      'the week against the week before · at least 2 marks · at once · Milena',
    );
    const term = { ...fall, condition: { ...fall.condition, period: 'term', minMarks: 1 } };
    expect(ruleSub(t, term, null, 'en-GB', 'quarter')).toBe(
      'the quarter against the quarter before · at least 1 mark · at once',
    );
    expect(ruleSub(t, term, null, 'en-GB', 'none')).toMatch(/^the term against the term before/);
  });
});

describe('Notification settings (notify.settings.title)', () => {
  it('opens from the inbox, lists the rules the app sends with switches, and quiet hours', async () => {
    const state = fakeApi({
      signedIn: true,
      alertRules: [
        rule('r1', { condition: { dir: 'worse', value: 5 } }),
        rule('r2', { event: 'absence', condition: {}, studentId: 'kid-mark', enabled: false }),
        rule('r3', { event: 'summary', condition: {}, when: 'weekly' }),
        // the homework digest says its own time
        rule('r4', { event: 'homework', condition: { time: '20:00' }, when: 'evening' }),
      ],
    });
    render(<App at="/inbox" />);
    await userEvent.click(await screen.findByRole('button', { name: /Notification settings/ }));
    expect(await screen.findByRole('heading', { name: 'Notification settings' })).toBeTruthy();
    expect(screen.getByText('3 of 4 on')).toBeTruthy();
    expect(screen.getByText('A mark below 5')).toBeTruthy();
    expect(screen.getByText('Weekly summary')).toBeTruthy();
    expect(screen.getByText(new RegExp(`^at the end of the week at ${clockTime('18:00', 'en-GB')}`))).toBeTruthy();
    expect(screen.getByText('Homework for tomorrow')).toBeTruthy();
    expect(screen.getByText(new RegExp(`^every evening at ${clockTime('20:00', 'en-GB')}`))).toBeTruthy();

    await userEvent.click(screen.getByRole('switch', { name: 'Absent from a lesson' }));
    await waitFor(() => expect(state.alertRules!.find((r) => r.id === 'r2')!.enabled).toBe(true));
    await userEvent.click(screen.getByRole('switch', { name: 'Quiet hours' }));
    await waitFor(() => expect(state.quietHours!.on).toBe(false));
    // channels: a browser without push says so, with no switch
    expect(screen.getByText('Push on this phone')).toBeTruthy();
    expect(await screen.findByText('This browser does not show push messages')).toBeTruthy();
    expect(screen.queryByRole('switch', { name: 'Push on this phone' })).toBeNull();
  });

  it('a rule opens its editor: the condition in the child’s scale, the check on data, save', async () => {
    const state = fakeApi({ signedIn: true, alertRules: [rule('r1', { condition: { dir: 'worse', value: 5 } })] });
    render(<App at="/more/notifications" />);
    await userEvent.click(await screen.findByRole('button', { name: /A mark below 5/ }));
    expect(await screen.findByRole('heading', { name: 'Rule' })).toBeTruthy();
    // the saved rule keeps its event
    expect(screen.getByRole('radio', { name: /A new mark/ }).getAttribute('aria-checked')).toBe('true');
    expect((screen.getByRole('radio', { name: /Absent from a lesson/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(await screen.findByText(/Would have come 2 times in the last two weeks: Maths 4, History 5/)).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: '6' }));
    await userEvent.click(screen.getByRole('button', { name: 'Evening, ' + clockTime('19:00', 'en-GB') }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(state.alertRules![0]).toMatchObject({ condition: { dir: 'worse', value: 6 }, when: 'evening' }),
    );
    expect(await screen.findByRole('heading', { name: 'Notification settings' })).toBeTruthy();
  });

  it('a new rule for every child is one per child', async () => {
    const state = fakeApi({ signedIn: true, alertRules: [] });
    render(<App at="/more/notifications" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Add a rule' }));
    expect(await screen.findByRole('heading', { name: 'New rule' })).toBeTruthy();
    await userEvent.click(screen.getByRole('radio', { name: /A mark changed or removed/ }));
    expect(screen.getByText('This event has no condition to set.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Create the rule' }));
    await waitFor(() => expect(state.alertRules).toHaveLength(2));
    expect(new Set(state.alertRules!.map((r) => r.studentId))).toEqual(new Set(['kid-milena', 'kid-mark']));
    expect(state.alertRules!.every((r) => r.event === 'changed')).toBe(true);
  });

  it('a tag rule: the default names presets; the editor picks tags, moments and the days before, and looks ahead', async () => {
    const state = fakeApi({
      signedIn: true,
      alertRules: [
        rule('r1', {
          event: 'tag',
          presetKey: 'tag.test-poem',
          condition: { presetKeys: ['test'], moments: ['new', 'evening'] },
        }),
      ],
    });
    render(<App at="/more/notifications" />);
    await userEvent.click(await screen.findByRole('button', { name: /Tags: Контрольная/ }));
    expect(await screen.findByRole('heading', { name: 'Rule' })).toBeTruthy();
    // its moments say when: no "when to send"
    expect(screen.queryByText('When to send')).toBeNull();
    expect(await screen.findByText('1 lesson in the next two weeks: Алгебра: Контрольная')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Стихотворение' }));
    await userEvent.click(screen.getByRole('button', { name: '3 days before' }));
    await userEvent.click(screen.getByRole('button', { name: '2 days' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      // by id now (the family's order), the moments in the editor's order
      expect(state.alertRules![0]!.condition).toEqual({
        tags: ['tag-poem', 'tag-test'],
        moments: ['new', 'before', 'evening'],
        daysBefore: 2,
      }),
    );
  });

  it('an average rule: direction, a step in the child’s numbers, the period and the least marks', async () => {
    const state = fakeApi({ signedIn: true, alertRules: [] });
    render(<App at="/more/notifications" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Add a rule' }));
    await userEvent.click(await screen.findByRole('radio', { name: /A subject’s average moved/ }));
    // the default rule's values to start from
    expect(screen.getByRole('button', { name: 'Fell' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('The week against the week before')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Either way' }));
    await userEvent.click(screen.getByRole('button', { name: '1.5' }));
    await userEvent.click(screen.getByRole('button', { name: 'Month' }));
    expect(screen.getByText('The month against the month before')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: '3' }));
    expect(screen.getByText('A subject’s average moved by 1.5 or more')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Create the rule' }));
    await waitFor(() => expect(state.alertRules).toHaveLength(2));
    for (const r of state.alertRules!)
      expect(r).toMatchObject({ event: 'average', condition: { dir: 'any', step: 1.5, period: 'month', minMarks: 3 } });
  });

  it('deleting asks once', async () => {
    const state = fakeApi({ signedIn: true, alertRules: [rule('r1')] });
    render(<App at="/more/notifications/r1" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Delete the rule' }));
    await waitFor(() => expect(state.alertRules).toHaveLength(0));
  });

  it('More has the entry', async () => {
    fakeApi({ signedIn: true });
    render(<App at="/more" />);
    await userEvent.click(await screen.findByRole('button', { name: /Notification settings/ }));
    expect(await screen.findByRole('heading', { name: 'Notification settings' })).toBeTruthy();
  });
});
