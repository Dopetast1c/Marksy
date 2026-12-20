import { be } from './be';
import { de } from './de';
import { en } from './en';
import { es } from './es';
import { fr } from './fr';
import { kk } from './kk';
import { nl } from './nl';
import { pl } from './pl';
import { pt } from './pt';
import { ro } from './ro';
import { ru } from './ru';
import { uk } from './uk';

// The tags a family starts with (docs/design.md 6.3): five kinds of work, the same in every language, each with a
// name in the interface language of whoever connected the diary and the keyword stems teachers write. The stems of a
// copied preset are those of that language plus those of the diary's own languages (manifest contentLanguages), so a
// family reading a Russian-language diary in a German interface still finds the Russian stem for a poem. Copied once, then the family's
// to edit; the preset key stays, and "is this a test" is "does the lesson carry the enabled tag with preset key test".

/** The presets in the order a family's list shows them */
export const PRESET_KEYS = ['poem', 'test', 'essay', 'bring', 'project'] as const;
export type TagPresetKey = (typeof PRESET_KEYS)[number];
export type TagField = 'topic' | 'homework';
export type TagTone = 'normal' | 'important';

/** The icons a tag may have, from the app's line icon set (the tag editor's picker) */
export const TAG_ICONS = ['book', 'test', 'pen', 'bag', 'folder', 'lab', 'bell', 'comment'] as const;
export type TagIcon = (typeof TAG_ICONS)[number];
/** The diary's lesson types a tag may also match, where the provider has lessonTypes */
export const TAG_LESSON_TYPES = ['test', 'lab'] as const;

/** What a preset is in every language */
interface PresetShape {
  key: TagPresetKey;
  icon: string;
  tone: TagTone;
  fields: TagField[];
  /** the diary's lesson types that carry the tag where the provider has lessonTypes; the test tag in any language */
  lessonTypes: string[] | null;
  prepDays: number | null;
  enabled: boolean;
}

/** One language's words for the presets: the name shown and the stems to look for */
export type PresetWords = Record<TagPresetKey, { name: string; keywords: string[] }>;

export interface TagPreset extends Omit<PresetShape, 'key'> {
  presetKey: TagPresetKey;
  name: string;
  keywords: string[];
}

const SHAPES: PresetShape[] = [
  {
    key: 'poem',
    icon: 'book',
    tone: 'normal',
    fields: ['homework', 'topic'],
    lessonTypes: null,
    prepDays: 4,
    enabled: true,
  },
  {
    key: 'test',
    icon: 'test',
    tone: 'important',
    fields: ['topic', 'homework'],
    lessonTypes: ['test'],
    prepDays: 3,
    enabled: true,
  },
  {
    key: 'essay',
    icon: 'pen',
    tone: 'normal',
    fields: ['homework', 'topic'],
    lessonTypes: null,
    prepDays: 3,
    enabled: true,
  },
  { key: 'bring', icon: 'bag', tone: 'normal', fields: ['homework'], lessonTypes: null, prepDays: null, enabled: true },
  {
    key: 'project',
    icon: 'folder',
    tone: 'normal',
    fields: ['homework', 'topic'],
    lessonTypes: null,
    prepDays: 7,
    enabled: false,
  },
];

/** Every language with presets: the twelve interface languages */
export const PRESET_WORDS: Readonly<Record<string, PresetWords>> = { ru, be, uk, kk, en, pl, de, es, pt, fr, nl, ro };

/** The base language of a tag like "pt-BR": "pt" */
const base = (lang: string) => lang.toLowerCase().split(/[-_]/)[0] ?? '';

/** Does this language have presets */
export const hasPresets = (lang: string) => base(lang) in PRESET_WORDS;

/**
 * The presets a new family gets: names in `lang` (English when it has none), stems of `lang` and of every content
 * language of the diary, each stem once.
 */
export function presetTags(lang: string, contentLanguages: readonly string[]): TagPreset[] {
  const named = PRESET_WORDS[base(lang)] ?? en;
  const sources = [named, ...contentLanguages.map((l) => PRESET_WORDS[base(l)]).filter((w) => !!w)];
  return SHAPES.map(({ key, ...shape }) => ({
    ...shape,
    fields: [...shape.fields],
    lessonTypes: shape.lessonTypes ? [...shape.lessonTypes] : null,
    presetKey: key,
    name: named[key].name,
    keywords: [...new Set(sources.flatMap((w) => w[key].keywords))],
  }));
}
