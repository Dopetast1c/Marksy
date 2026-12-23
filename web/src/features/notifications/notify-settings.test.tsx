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
});

describe('Notification settings (notify.settings.title)', () => {
  it('opens from the inbox, lists the rules the app sends with switches, and quiet hours', async () => {
    const state = fakeApi({
      signedIn: true,
      alertRules: [
        rule('r1', { condition: { dir: 'worse', value: 5 } }),
        rule('r2', { event: 'absence', condition: {}, studentId: 'kid-mark', enabled: false }),
        // not sent yet: not listed
        rule('r3', { event: 'summary', condition: {}, when: 'weekly' }),
      ],
    });
    render(<App at="/inbox" />);
    await userEvent.click(await screen.findByRole('button', { name: /Notification settings/ }));
    expect(await screen.findByRole('heading', { name: 'Notification settings' })).toBeTruthy();
    expect(screen.getByText('1 of 2 on')).toBeTruthy();
    expect(screen.getByText('A mark below 5')).toBeTruthy();
    expect(screen.queryByText('Weekly summary')).toBeNull();

    await userEvent.click(screen.getByRole('switch', { name: 'Absent from a lesson' }));
    await waitFor(() => expect(state.alertRules!.find((r) => r.id === 'r2')!.enabled).toBe(true));
    await userEvent.click(screen.getByRole('switch', { name: 'Quiet hours' }));
    await waitFor(() => expect(state.quietHours!.on).toBe(false));
  });

  it('More has the entry', async () => {
    fakeApi({ signedIn: true });
    render(<App at="/more" />);
    await userEvent.click(await screen.findByRole('button', { name: /Notification settings/ }));
    expect(await screen.findByRole('heading', { name: 'Notification settings' })).toBeTruthy();
  });
});
