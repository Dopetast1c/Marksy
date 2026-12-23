import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../app/App';
import { initI18n } from '../../i18n';
import { useDevice } from '../../state/store';
import { fakeApi } from '../../test/fake-api';
import type { FakeState } from '../../test/fake-api';

beforeAll(() => {
  initI18n('en');
});
beforeEach(() => {
  useDevice.setState({ pick: null, alwaysLast: false });
});

type Row = NonNullable<FakeState['notifications']>[number];
const row = (id: string, at: string, extra: Partial<Row> = {}): Row => ({
  id,
  studentId: null,
  severity: 'info',
  title: 'notification.syncPaused.title',
  body: 'notification.syncPaused.body',
  params: { until: '2026-12-23T10:00:00.000Z' },
  link: '/sync',
  channels: [],
  at,
  readAt: null,
  ...extra,
});

describe('Notifications (notify.inbox.title)', () => {
  it('the bell counts the unread rows and opens the inbox, days newest first', async () => {
    const now = new Date();
    const hourAgo = new Date(now.getTime() - 3_600_000).toISOString();
    const lastWeek = new Date(now.getTime() - 8 * 86_400_000).toISOString();
    fakeApi({
      signedIn: true,
      notifications: [
        row('n1', hourAgo, {
          studentId: 'kid-mark',
          title: 'notification.childFollowed.title',
          body: null,
          params: { child: 'Марк' },
          link: '/family',
          channels: ['push', 'telegram'],
        }),
        row('n2', lastWeek, { readAt: lastWeek }),
      ],
    });
    render(<App at="/pick" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 new' }));
    expect(await screen.findByRole('heading', { name: 'Notifications' })).toBeTruthy();
    expect(screen.getByText('all children · last 180 days')).toBeTruthy();
    // a parent reads the child's name first; how it came; the moment of a pause in words
    expect(await screen.findByText('Марк · Another family now follows Марк')).toBeTruthy();
    expect(screen.getByText('push, TG')).toBeTruthy();
    // the moment in words, never the ISO string the server stored
    expect(screen.getByText(/^Marksy will try again after 23 December at \d\d:00\.$/)).toBeTruthy();
    expect(screen.getByText('Today')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Mark all read' })).toBeTruthy();
  });

  it('a tap marks the row read, makes its child the selected one and opens what it is about', async () => {
    const api = fakeApi({
      signedIn: true,
      notifications: [row('n1', new Date().toISOString(), { studentId: 'kid-mark', link: '/sync' })],
    });
    render(<App at="/inbox" />);
    await userEvent.click(await screen.findByRole('button', { name: /The diary is not answering/ }));
    expect(await screen.findByRole('heading', { name: 'Sync' })).toBeTruthy();
    expect(api.calls).toContain('POST /api/notifications/n1/read');
    expect(useDevice.getState().pick?.id).toBe('kid-mark');
  });

  it('"Mark all read" empties the count; nothing yet says so', async () => {
    const api = fakeApi({
      signedIn: true,
      notifications: [row('n1', new Date().toISOString()), row('n2', new Date().toISOString())],
    });
    const view = render(<App at="/inbox" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Mark all read' }));
    expect(api.calls).toContain('POST /api/notifications/read-all');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Mark all read' })).toBeNull());
    view.unmount();

    fakeApi({ signedIn: true, notifications: [] });
    render(<App at="/inbox" />);
    expect(await screen.findByText('Nothing has come yet')).toBeTruthy();
  });

  it('a student’s inbox is their own; the bell sits on the tab screens, not on a screen with a back button', async () => {
    fakeApi({ signedIn: true, role: 'student', notifications: [] });
    const view = render(<App at="/inbox" />);
    expect(await screen.findByText('Милена · last 180 days')).toBeTruthy();
    view.unmount();

    render(<App at="/s/kid-milena/marks" />);
    const marks = await screen.findByRole('heading', { name: 'Marks' });
    expect(within(marks.closest('header')!).getByRole('button', { name: 'Notifications' })).toBeTruthy();
  });
});
