import type { ProviderAnswer } from './errors';

// The system's answer to a failed request as the family's adults may read it on the Sync screen (design.md 10.4,
// ux-principles D71): the credentials the run used, in every way a server is likely to echo them, anything shaped like
// a token and long secrets are replaced by "•••", and the text is cut to MAX_TEXT characters. Provider-agnostic: the
// collector calls it with the run's credentials.

export const MAX_TEXT = 2000;
export const MASK = '•••';

/** A JWT, or any unbroken run of 32 or more key-like characters (a token, a session id, a hash) */
const TOKENISH = /eyJ[\w-]*\.[\w-]*\.[\w-]*|[A-Za-z0-9_\-+/=]{32,}/g;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** JSON inside a string, as JSON.stringify writes it */
const json = (s: string) => JSON.stringify(s).slice(1, -1);
/** non-ASCII as \uXXXX (Python's json.dumps, many Java and PHP setups) */
const jsonAscii = (s: string) =>
  json(s).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
/** a form body: + for a space, and !'()* encoded too */
const form = (s: string) =>
  encodeURIComponent(s)
    .replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/%20/g, '+');
const html = (s: string, apos: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": apos })[c]!);
/** base64 of the UTF-8 bytes, without the padding (an echoed Basic authorization header) */
const base64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/=+$/, '');

/** every form in which a server may echo one secret */
function formsOf(s: string): string[] {
  return [
    s,
    json(s),
    json(s).replace(/\//g, '\\/'), // PHP's json_encode
    jsonAscii(s),
    jsonAscii(s).replace(/\//g, '\\/'),
    encodeURIComponent(s),
    encodeURIComponent(s).replace(/%20/g, '+'),
    form(s),
    html(s, '&#39;'),
    html(s, '&#x27;'),
    html(s, '&apos;'),
  ];
}

export function maskAnswer(answer: ProviderAnswer, secrets: readonly string[]): ProviderAnswer {
  const pairs = secrets.flatMap((a) => secrets.filter((b) => b !== a).map((b) => `${a}:${b}`));
  const forms = [...secrets.flatMap(formsOf), ...pairs.map(base64)];
  // the longest first, so a password that contains the login is masked whole; too short to mask safely: left alone
  const patterns = [...new Set(forms)]
    .filter((x) => x.length >= 3)
    .sort((a, b) => b.length - a.length)
    .map((x) => new RegExp(escape(x), 'gi'));
  const mask = (text: string) => patterns.reduce((t, p) => t.replace(p, MASK), text).replace(TOKENISH, MASK);
  let text = mask(answer.text);
  if (text.length > MAX_TEXT) text = `${text.slice(0, MAX_TEXT)}…`;
  // the endpoint is the provider's name for the request, but a path may carry a login or an id too
  return { endpoint: mask(answer.endpoint).slice(0, 80), status: answer.status, text };
}
