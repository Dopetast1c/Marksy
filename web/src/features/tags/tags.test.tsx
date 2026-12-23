import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../app/App';
import { initI18n } from '../../i18n';
import { useDevice, useMarkFilter, usePeriod } from '../../state/store';
import { fakeApi, KIDS } from '../../test/fake-api';

// Tags (docs/design.md 6.3): the row in More, the list with its switches and "In the timetable now", the editor with
// its live check, the Tags chip of the mark filter, and "Don't forget" on the simple Home.

beforeAll(() => {
  initI18n('en');
});
beforeEach(() => {
  usePeriod.setState({ kind: 'week', offset: 0 });
  useMarkFilter.setState({ comments: false, tags: [], tagMode: 'any' });
  useDevice.setState({ pick: null, alwaysLast: false });
});

const [milena] = KIDS as [(typeof KIDS)[number]];

describe('Tags', () => {
  it('More names the tags that are on; the list switches one off and shows what is in the timetable', async () => {
    const api = fakeApi({ signedIn: true });
    const user = userEvent.setup();
    render(<App at="/more" />);
    const row = await screen.findByRole('button', { name: /^Tags/ });
    expect(await within(row).findByText('2 on · стихотворение, контрольная')).toBeTruthy();
    await user.click(row);
    expect(await screen.findByRole('heading', { name: 'Tags' })).toBeTruthy();
    expect(screen.getByText('topic and homework: стих, наизусть')).toBeTruthy();
    expect(screen.getByText('lesson type “test” or topic and homework: контрольн, к/р')).toBeTruthy();
    expect(screen.getByText('prepare 3 days ahead · important · every student')).toBeTruthy();
    // "In the timetable now": the hits of the next two weeks, "Tag · Subject"
    expect(await screen.findByText('Контрольная · Физика')).toBeTruthy();
    expect(screen.getByText('Стихотворение · Литература')).toBeTruthy();
    // no entry to the notification rules before M9
    expect(screen.queryByText(/notification/i)).toBeNull();

    await user.click(screen.getByRole('switch', { name: 'Стихотворение' }));
    await waitFor(() => expect(api.bodies['PUT /api/tags/tag-poem']).toMatchObject({ enabled: false }));
    expect(api.bodies['PUT /api/tags/tag-poem']).toMatchObject({
      name: 'Стихотворение',
      keywords: ['стих', 'наизусть'],
    });
  });

  it('a new tag: the live check finds the lessons as words are added, then it is created', async () => {
    const api = fakeApi({ signedIn: true });
    const user = userEvent.setup();
    render(<App at="/more/tags/new" />);
    expect(await screen.findByRole('heading', { name: 'New tag' })).toBeTruthy();
    expect(screen.getByText('Add at least one word.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create the tag' })).toHaveProperty('disabled', true);
    await user.type(screen.getByLabelText('Name'), 'Стихи');
    await user.type(screen.getByRole('textbox', { name: 'Words to look for' }), 'стих{Enter}');
    // the check: where the draft lands, for the child this device continues with
    expect(await screen.findByText('Литература')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Important' }));
    await user.click(screen.getByRole('button', { name: '5' }));
    await user.click(screen.getByRole('button', { name: 'Create the tag' }));
    await waitFor(() => expect(api.bodies['POST /api/tags']).toBeTruthy());
    expect(api.bodies['POST /api/tags']).toMatchObject({
      name: 'Стихи',
      keywords: ['стих'],
      fields: ['topic', 'homework'],
      tone: 'important',
      prepDays: 5,
      studentIds: null,
    });
    expect(await screen.findByRole('heading', { name: 'Tags' })).toBeTruthy();
  });

  it('a student’s own tag is for them alone: no "For whom"', async () => {
    const api = fakeApi({ signedIn: true, role: 'student' });
    const user = userEvent.setup();
    render(<App at="/more/tags/new" />);
    expect(await screen.findByRole('heading', { name: 'New tag' })).toBeTruthy();
    expect(screen.queryByText('For whom')).toBeNull();
    await user.type(screen.getByLabelText('Name'), 'Моё');
    await user.type(screen.getByRole('textbox', { name: 'Words to look for' }), 'клей{Enter}');
    await user.click(screen.getByRole('button', { name: 'Create the tag' }));
    await waitFor(() => expect(api.bodies['POST /api/tags']).toMatchObject({ studentIds: [milena.id] }));
  });

  it('deleting asks once', async () => {
    const api = fakeApi({ signedIn: true });
    const user = userEvent.setup();
    render(<App at="/more/tags/tag-poem" />);
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(screen.getByText(/Delete the tag “Стихотворение”\?/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Delete the tag' }));
    await waitFor(() => expect(api.calls).toContain('DELETE /api/tags/tag-poem'));
  });
});

describe('the tag filters of the period sheet', () => {
  it('ticks tags with their counts, any or all once two are on, and asks for those marks', async () => {
    const api = fakeApi({ signedIn: true });
    const user = userEvent.setup();
    render(<App at={`/s/${milena.id}/marks`} />);
    await user.click(await screen.findByRole('button', { name: 'Period and filters' }));
    const sheet = await screen.findByRole('dialog', { name: 'Period and filters' });
    // each tag with its marks of the period; the main button counts what the list will show, live
    expect(await within(sheet).findByRole('button', { name: 'Show 12 marks' })).toBeTruthy();
    const test = within(sheet).getByRole('button', { name: /Контрольная/ });
    const poem = within(sheet).getByRole('button', { name: /Стихотворение/ });
    expect(within(test).getByText('4')).toBeTruthy();
    expect(within(poem).getByText('2')).toBeTruthy();
    await user.click(test);
    expect(within(sheet).getByRole('button', { name: 'Show 4 marks' })).toBeTruthy();
    // one tag: nothing to combine yet
    expect(within(sheet).queryByRole('button', { name: 'All at once' })).toBeNull();
    await user.click(poem);
    expect(within(sheet).getByRole('button', { name: 'Show 5 marks' })).toBeTruthy();
    expect(within(sheet).getByText('Lessons with at least one of the ticked tags.')).toBeTruthy();
    await user.click(within(sheet).getByRole('button', { name: 'All at once' }));
    expect(within(sheet).getByText('Only lessons with every ticked tag.')).toBeTruthy();
    await user.click(within(sheet).getByRole('button', { name: 'Show 1 mark' }));
    await waitFor(() =>
      expect(
        api.urls.some(
          (u) => u.includes('/marks?') && u.includes('tags=tag-test%2Ctag-poem') && u.includes('tagMode=all'),
        ),
      ).toBe(true),
    );
    // the bar's badge counts both tags
    expect(screen.getByRole('button', { name: 'Period and filters, filters on: 2' })).toBeTruthy();
    // an empty list says the filter in words: all at once is "… and …"
    expect(
      await screen.findByText('No marks for lessons tagged стихотворение and контрольная in this period.'),
    ).toBeTruthy();
  });

  it('the subject screen counts that subject’s marks, zero included', async () => {
    const api = fakeApi({ signedIn: true });
    const user = userEvent.setup();
    render(<App at={`/s/${milena.id}/subjects/sub-al`} />);
    await user.click(await screen.findByRole('button', { name: 'Period and filters' }));
    const sheet = await screen.findByRole('dialog', { name: 'Period and filters' });
    expect(await within(sheet).findByRole('button', { name: 'Show 3 marks' })).toBeTruthy();
    await user.click(within(sheet).getByRole('button', { name: /Контрольная/ }));
    expect(within(sheet).getByRole('button', { name: 'Show 0 marks' })).toBeTruthy();
    expect(api.urls.some((u) => u.includes('/tags/marks?') && u.includes('subject=sub-al'))).toBe(true);
  });
});

describe('Don’t forget', () => {
  it('the simple Home lists the lessons with a tag in the next 7 days', async () => {
    const api = fakeApi({ signedIn: true, role: 'student', uiMode: 'simple' });
    render(<App at={`/s/${milena.id}`} />);
    expect(await screen.findByRole('heading', { name: 'Don’t forget' })).toBeTruthy();
    expect(screen.getByText('Контрольная: Физика')).toBeTruthy();
    expect(screen.getByText('Стихотворение: Литература')).toBeTruthy();
    expect(api.urls.some((u) => u.includes('/tag-hits?days=7'))).toBe(true);
  });
});
