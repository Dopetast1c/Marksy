// docs/tokens.json to CSS (docs/design.md 12): the variables of docs/mockups.html (--bg, --accent, --band-good-fg, ...)
// for the light theme, the dark theme by preference and by data-theme, and a Tailwind `@theme inline` block that maps
// utilities (bg-surface, text-ink, text-band-good-fg, rounded-lg, shadow-card, text-h1) onto those variables, so a
// theme or palette switch changes variables only. The variables are unlayered; where a Tailwind key has the same name
// as one of them (--font-body, --shadow-card), Tailwind's own `theme` layer copy loses to it, which is what we want.

type Leaf = string | number | null;
interface Tokens {
  color: { light: ColorSet; dark: ColorSet; subject: Record<string, unknown> };
  font: { display: string; body: string; bodyOptions: Record<string, string> };
  palette: Record<string, unknown>;
  typeScale: Record<string, Record<string, Leaf>>;
  radius: Record<string, string>;
  space: Record<string, string>;
  shadow: { card: string; cardDark?: string };
  tap: { min: string };
  layout: { appMax: string; narrowMax: string };
  motion: { periodSlide: { distance: string; duration: string } };
  avatar: Record<string, Record<string, string> | string>;
}
interface ColorSet {
  [k: string]: string | Record<string, string | Record<string, string>>;
}

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** Every colour of one theme as [variable name, value], in file order: bg, accent-ink, band-top-fg-text, holiday-fill */
export function colorVars(set: ColorSet): [string, string][] {
  const out: [string, string][] = [];
  const walk = (o: Record<string, unknown>, prefix: string) => {
    for (const [k, v] of Object.entries(o)) {
      const name = prefix ? `${prefix}-${kebab(k)}` : kebab(k);
      if (typeof v === 'string') out.push([name, v]);
      else if (v && typeof v === 'object') walk(v as Record<string, unknown>, name);
    }
  };
  walk(set, '');
  return out;
}

const block = (selector: string, lines: string[]) => `${selector} {\n${lines.map((l) => `  ${l}`).join('\n')}\n}`;

export function tokensToCss(t: Tokens): string {
  const light = colorVars(t.color.light);
  const dark = colorVars(t.color.dark);
  const subjectText = t.color.subject.textLightness as { light: string; dark: string };
  const accent = t.color.subject.accent as {
    headerTint: string;
    soft: string;
    title: string;
    onAccent: { light: string; dark: string };
  };
  const common = [
    `--font-display: ${t.font.display};`,
    `--font-body: ${t.font.body};`,
    // every body font by itself, for the samples of Appearance (look.title)
    ...Object.entries(t.font.bodyOptions)
      .filter(([k]) => !k.startsWith('$'))
      .map(([k, v]) => `--font-option-${k}: ${v};`),
    ...Object.entries(t.radius).map(([k, v]) => `--r-${k}: ${v};`),
    `--tap-min: ${t.tap.min};`,
    `--app-max: ${t.layout.appMax};`,
    `--narrow-max: ${t.layout.narrowMax};`,
    `--slide-distance: ${t.motion.periodSlide.distance};`,
    `--slide-duration: ${t.motion.periodSlide.duration};`,
    ...Object.entries(t.avatar)
      .filter(([group]) => !group.startsWith('$'))
      .flatMap(([group, values]) =>
        Object.entries(values as Record<string, string>).map(([k, v]) => `--av-${group}-${k}: ${v};`),
      ),
  ];
  const lightLines = [
    'color-scheme: light;',
    ...light.map(([k, v]) => `--${k}: ${v};`),
    `--shadow-card: ${t.shadow.card};`,
    `--subj-text-l: ${subjectText.light};`,
    `--subj-on: ${accent.onAccent.light};`,
  ];
  const darkLines = [
    'color-scheme: dark;',
    ...dark.map(([k, v]) => `--${k}: ${v};`),
    `--shadow-card: ${t.shadow.cardDark ?? t.shadow.card};`,
    `--subj-text-l: ${subjectText.dark};`,
    `--subj-on: ${accent.onAccent.dark};`,
  ];
  const theme = [
    '--color-*: initial;',
    ...light.map(([k]) => `--color-${k}: var(--${k});`),
    '--font-*: initial;',
    '--font-display: var(--font-display);',
    '--font-body: var(--font-body);',
    '--radius-*: initial;',
    ...Object.keys(t.radius).map((k) => `--radius-${k}: var(--r-${k});`),
    '--shadow-*: initial;',
    '--shadow-card: var(--shadow-card);',
    // the space scale is n × 4 px (space.1); Tailwind's p-3, gap-4 multiply --spacing
    `--spacing: ${t.space['1']};`,
    // the app column, the sign-in forms and the bottom sheets (layout): max-w-app, max-w-narrow
    '--container-app: var(--app-max);',
    '--container-narrow: var(--narrow-max);',
    '--text-*: initial;',
    ...Object.entries(t.typeScale).flatMap(([k, v]) => [
      `--text-${k}: ${v.size};`,
      `--text-${k}--line-height: ${v.lineHeight};`,
      ...(v.weight != null ? [`--text-${k}--font-weight: ${v.weight};`] : []),
      ...(v.letterSpacing != null ? [`--text-${k}--letter-spacing: ${v.letterSpacing};`] : []),
    ]),
  ];
  // the subject palette's fill (6.6): the hue comes from --sh on the element, grey sets --ss to 0%
  const fill = String(t.color.subject.fill).replace(
    /^hsl\(h (\S+) (\S+)\)$/,
    (_, s: string, l: string) => `hsl(var(--sh, 210) var(--ss, ${s}) ${l})`,
  );
  // the subject screen's accent (D45): "hsl(h s l)" with the hue and saturation from the element, l a number or the
  // theme's text lightness; bg, surface, ink are the theme's variables
  const mix = (v: string) =>
    v
      .replace(
        /hsl\(h s (\S+)\)/g,
        (_, l: string) => `hsl(var(--sh, 210) var(--ss, 62%) ${l === 'text' ? 'var(--subj-text-l)' : l})`,
      )
      .replace(/, (bg|surface|ink)\)$/, (_, v2: string) => `, var(--${v2}))`);
  const subjectUtility = [
    `@utility bg-subject {\n  background-color: ${fill};\n}`,
    `@utility bg-subject-tint {\n  background-color: ${mix(accent.headerTint)};\n}`,
    `@utility text-subject-title {\n  color: ${mix(accent.title)};\n}`,
    // inside it, the app accent (bg-accent, text-accent, accent-soft, accent-ink) is the subject's
    [
      '@utility subject-accent {',
      '  --accent: hsl(var(--sh, 210) var(--ss, 62%) var(--subj-text-l));',
      `  --accent-soft: ${mix(accent.soft)};`,
      '  --accent-ink: var(--subj-on);',
      '}',
    ].join('\n'),
  ].join('\n\n');
  return [
    '/* Generated by web/scripts/tokens-to-css.ts from docs/tokens.json. Do not edit: change the tokens and run\n   pnpm --filter @marksy/web tokens. */',
    block(':root', [...common, ...lightLines]),
    [
      '@media (prefers-color-scheme: dark) {',
      '  :root:not([data-theme="light"]) {',
      ...darkLines.map((l) => `    ${l}`),
      '  }',
      '}',
    ].join('\n'),
    block(':root[data-theme="dark"]', darkLines),
    ...paletteBlocks(t),
    ...Object.entries(t.font.bodyOptions as Record<string, string>)
      .filter(([k]) => !k.startsWith('$'))
      .map(([k, v]) => block(`:root[data-font="${k}"]`, [`--font-body: ${v};`])),
    block('@theme inline', theme),
    subjectUtility,
    '',
  ].join('\n\n');
}

/**
 * The appearance palettes (design.md 5.6a): each changes only bg, accent, accent-soft and accent-ink, in both themes;
 * the dark blocks are more specific than the light one, so a palette follows the theme the way the base colours do.
 * Band, severity and subject colours never change with it.
 */
function paletteBlocks(t: Tokens): string[] {
  type Swatch = Record<'bg' | 'accent' | 'accent-soft' | 'accent-ink', string>;
  const vars = (s: Swatch) => Object.entries(s).map(([k, v]) => `--${k}: ${v};`);
  const palettes = Object.entries(t.palette as Record<string, { light: Swatch | null; dark: Swatch | null }>).filter(
    ([k]) => !k.startsWith('$'),
  );
  // the swatches of Appearance (look.title) show every palette at once, so each also has its colours under [data-swatch]; the
  // default palette is the theme's own colours
  const base = (c: ColorSet): Swatch => ({
    bg: c.bg as string,
    accent: c.accent as string,
    'accent-soft': c.accentSoft as string,
    'accent-ink': c.accentInk as string,
  });
  const sw = (s: Swatch) => [`--sw-bg: ${s.bg};`, `--sw-accent: ${s.accent};`];
  const swatches = palettes.flatMap(([k, p]) => {
    const light = p.light ?? base(t.color.light);
    const dark = p.dark ?? base(t.color.dark);
    return [
      block(`[data-swatch="${k}"]`, sw(light)),
      [
        '@media (prefers-color-scheme: dark) {',
        `  :root:not([data-theme="light"]) [data-swatch="${k}"] {`,
        ...sw(dark).map((l) => `    ${l}`),
        '  }',
        '}',
      ].join('\n'),
      block(`:root[data-theme="dark"] [data-swatch="${k}"]`, sw(dark)),
    ];
  });
  return [
    ...swatches,
    ...palettes
      .filter(([, p]) => p.light && p.dark)
      .flatMap(([k, p]) => [
        block(`:root[data-palette="${k}"]`, vars(p.light!)),
        [
          '@media (prefers-color-scheme: dark) {',
          `  :root[data-palette="${k}"]:not([data-theme="light"]) {`,
          ...vars(p.dark!).map((l) => `    ${l}`),
          '  }',
          '}',
        ].join('\n'),
        block(`:root[data-palette="${k}"][data-theme="dark"]`, vars(p.dark!)),
      ]),
  ];
}

/** Hues of the subject palette (6.6); null is grey */
export function subjectHues(t: Tokens): Record<string, number | null> {
  return Object.fromEntries(
    Object.entries(t.color.subject).filter(([k, v]) => !k.startsWith('$') && (typeof v === 'number' || v === null)),
  ) as Record<string, number | null>;
}
