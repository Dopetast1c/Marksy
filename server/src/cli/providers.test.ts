import { describe, expect, it } from 'vitest';
import { providerRefusal } from './providers';

describe('providerRefusal', () => {
  const offered = ['real-diary'];

  it('an offered provider is allowed', () => {
    expect(providerRefusal('sync:once', { id: 'real-diary', offered, registered: true })).toBeNull();
  });

  it('a demo diary is refused by name, with what is offered', () => {
    const text = providerRefusal('dev:connect', { id: 'demo-full', offered, registered: true });
    expect(text).toMatch(/^dev:connect: demo-full is a demo diary/);
    expect(text).toContain('Offered: real-diary');
  });

  it('an unknown provider and no provider at all are refused too', () => {
    expect(providerRefusal('sync:once', { id: 'nope', offered, registered: false })).toBe(
      'sync:once: no provider nope. Offered: real-diary',
    );
    expect(providerRefusal('sync:once', { id: undefined, offered: [], registered: false })).toMatch(
      /no provider is offered/,
    );
  });
});
