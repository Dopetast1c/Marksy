import { describe, expect, it } from 'vitest';
import { MASK, MAX_TEXT, maskAnswer } from './answer';
import { ProviderAuthError, withAnswer } from './errors';

const answer = (text: string, status = 400) => ({ endpoint: 'login', status, text });

describe('maskAnswer', () => {
  it('masks the login and the password, in any case and as JSON or a URL writes them', () => {
    const out = maskAnswer(
      answer('{"message":"User Parent.Demo not found","echo":"pa\\"ss word","next":"/x?u=pa%22ss%20word"}'),
      ['parent.demo', 'pa"ss word'],
    );
    expect(out.text).toBe(`{"message":"User ${MASK} not found","echo":"${MASK}","next":"/x?u=${MASK}"}`);
    expect(out.status).toBe(400);
  });

  it('masks the forms other servers echo: \\uXXXX, \\/, HTML entities, a form body, a Basic header', () => {
    const login = 'parent.demo';
    const password = 'пароль/7 & "x"!';
    const echoes = [
      JSON.stringify(password).slice(1, -1).replace(/\//g, '\\/'),
      '\\u043f\\u0430\\u0440\\u043e\\u043b\\u044c\\/7 & \\"x\\"!',
      'пароль/7 &amp; &quot;x&quot;!',
      encodeURIComponent(password).replace(/%20/g, '+').replace('!', '%21'),
      btoa(String.fromCharCode(...new TextEncoder().encode(`${login}:${password}`))),
    ];
    for (const echo of echoes) {
      const out = maskAnswer(answer(`seen: ${echo} end`), [login, password]).text;
      expect(out, echo).toBe(`seen: ${MASK} end`);
    }
  });

  it('masks the endpoint too', () => {
    expect(maskAnswer({ endpoint: 'GET /users/parent.demo/x', status: 404, text: '' }, ['parent.demo']).endpoint).toBe(
      `GET /users/${MASK}/x`,
    );
  });

  it('masks a password that contains the login whole', () => {
    expect(maskAnswer(answer('login demo, password demo2024'), ['demo', 'demo2024']).text).toBe(
      `login ${MASK}, password ${MASK}`,
    );
  });

  it('masks tokens and long secrets, keeps ordinary words and numbers', () => {
    // a fictional token, built from its parts so that no token-shaped literal sits in the repository
    const jwt = ['eyJhbGciOiJub25lIn0', 'eyJzdWIiOiJkZW1vIn0', 'ZmFrZQ'].join('.');
    const out = maskAnswer(
      answer(`{"auth":"${jwt}","sid":"${'a1'.repeat(20)}","code":"too_many_attempts","n":42}`),
      [],
    );
    expect(out.text).toBe(`{"auth":"${MASK}","sid":"${MASK}","code":"too_many_attempts","n":42}`);
  });

  it('cuts a long body and ignores secrets too short to mask safely', () => {
    const out = maskAnswer(answer('x '.repeat(MAX_TEXT)), ['x']);
    expect(out.text).toHaveLength(MAX_TEXT + 1);
    expect(out.text.endsWith('…')).toBe(true);
  });
});

describe('withAnswer', () => {
  it('keeps the answer apart from the message', () => {
    const err = withAnswer(new ProviderAuthError('Login rejected'), answer('{"message":"bad"}'));
    expect(err.message).toBe('Login rejected');
    expect(err.answer).toEqual(answer('{"message":"bad"}'));
    expect(err).toBeInstanceOf(ProviderAuthError);
  });
});
