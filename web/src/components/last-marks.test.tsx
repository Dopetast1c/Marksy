import { render } from '@testing-library/react';
import { beforeAll, describe, expect, it } from 'vitest';
import { initI18n } from '../i18n';
import { LastMarks } from './LessonRow';

// The last marks under a lesson (design.md 5.5, D65): the viewer's scope and order, one capsule per earlier term with
// its short name first, never mixed between terms.

beforeAll(() => {
  initI18n('en');
});

type Kind = 'quarter' | 'trimester' | 'semester' | 'other';
const term = (index: number, kind: Kind = 'quarter', shortLabel: string | null = null) => ({ kind, index, shortLabel });
const mark = (raw: string, t: ReturnType<typeof term> | null) => ({
  id: `m-${raw}-${t?.index ?? 0}-${Math.random()}`,
  values: [Number(raw)],
  raw,
  kind: 'numeric',
  band: 'good' as const,
  term: t,
});
const facts = (current: ReturnType<typeof term> | null, last: ReturnType<typeof mark>[]) => ({
  term: current,
  average: 8,
  last,
  lastDate: '2026-10-14',
  since: 2,
});

/** what is on screen, in order: a capsule as [label marks…] (its spoken name left out), a current mark as itself */
function shown(el: HTMLElement): string {
  const out: string[] = [];
  const root = el.firstElementChild!;
  // a mark chip is the only tabular-nums span here
  root.querySelectorAll('[data-earlier-term], .tabular-nums').forEach((n) => {
    if (n.hasAttribute('data-earlier-term')) {
      const label = n.querySelector('[aria-hidden]')?.textContent ?? '';
      const marks = [...n.querySelectorAll('.tabular-nums')].map((c) => c.textContent);
      out.push(`[${[label, ...marks].join(' ')}]`);
    } else if (!n.closest('[data-earlier-term]')) out.push(n.textContent ?? '');
  });
  return out.join(' ');
}

// oldest first, as the server sends them: two marks of the first quarter, then 9 9 of the second
const Q1 = term(1);
const Q2 = term(2);
const boundary = facts(Q2, [mark('10', Q1), mark('10', Q1), mark('7', Q1), mark('9', Q2), mark('9', Q2)]);

describe('LastMarks', () => {
  it('newest first: the current term’s marks, then the earlier term’s capsule, newest inside too', () => {
    const { container } = render(<LastMarks facts={boundary} scope="year" order="newest" />);
    expect(shown(container)).toBe('9 9 [Qtr I 7 10 10]');
  });

  it('oldest first: the capsule first, as the marks came', () => {
    const { container } = render(<LastMarks facts={boundary} scope="year" order="oldest" />);
    expect(shown(container)).toBe('[Qtr I 10 10 7] 9 9');
  });

  it('this term only: no capsule, the term’s own marks in either order', () => {
    const newest = render(<LastMarks facts={boundary} scope="term" order="newest" />);
    expect(shown(newest.container)).toBe('9 9');
    expect(newest.container.querySelector('[data-earlier-term]')).toBeNull();
    newest.unmount();
    const oldest = render(<LastMarks facts={boundary} scope="term" order="oldest" />);
    expect(shown(oldest.container)).toBe('9 9');
  });

  it('two boundaries inside the five: one capsule per term, never mixed', () => {
    const T1 = term(1, 'trimester');
    const T2 = term(2, 'trimester');
    const T3 = term(3, 'trimester');
    const f = facts(T3, [mark('6', T1), mark('7', T2), mark('8', T2), mark('9', T3), mark('10', T3)]);
    const { container } = render(<LastMarks facts={f} scope="year" order="newest" />);
    expect(shown(container)).toBe('10 9 [Tri II 8 7] [Tri I 6]');
    expect(container.querySelectorAll('[data-earlier-term]')).toHaveLength(2);
  });

  it('no marks in the current term: the earlier ones in their capsule', () => {
    const f = facts(Q2, [mark('7', Q1), mark('8', Q1)]);
    const { container } = render(<LastMarks facts={f} scope="year" order="newest" />);
    expect(shown(container)).toBe('[Qtr I 8 7]');
  });

  it('a diary without terms: plain marks, no capsule', () => {
    const f = facts(null, [mark('7', null), mark('8', null)]);
    const { container } = render(<LastMarks facts={f} scope="year" order="oldest" />);
    expect(shown(container)).toBe('7 8');
    expect(container.querySelector('[data-earlier-term]')).toBeNull();
  });

  it('each kind’s short word; the diary’s own short name wins; the full name is read first', () => {
    const cases: [ReturnType<typeof term>, string, string][] = [
      [term(1, 'quarter'), 'Qtr I', 'Quarter I'],
      [term(1, 'trimester'), 'Tri I', 'Trimester I'],
      [term(1, 'semester'), 'Sem I', 'Semester I'],
      [term(1, 'other'), 'Term I', 'Term I'],
      [term(1, 'semester', '1 sem.'), '1 sem.', 'Semester I'],
    ];
    for (const [earlier, label, spoken] of cases) {
      const current = { ...earlier, index: 2, shortLabel: null };
      const { container, unmount } = render(
        <LastMarks facts={facts(current, [mark('7', earlier), mark('9', current)])} scope="year" order="oldest" />,
      );
      const capsule = container.querySelector('[data-earlier-term]')!;
      expect(capsule.querySelector('[aria-hidden]')!.textContent).toBe(label);
      // the screen reader hears the term's name before its marks
      expect(capsule.querySelector('.sr-only')!.textContent).toBe(spoken);
      expect(capsule.textContent!.indexOf(spoken)).toBeLessThan(capsule.textContent!.indexOf('7'));
      unmount();
    }
  });
});
