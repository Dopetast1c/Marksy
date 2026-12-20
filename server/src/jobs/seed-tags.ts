import { asc, sql } from 'drizzle-orm';
import { families } from '../db/schema';
import { familyLanguage, recomputeFamilyTags, seedFamilyTags } from '../family/tags';
import type { BackgroundJob } from './runner';

// The one-time job of 1.2.0 (M6): every family that existed before tags gets the presets once, named in its first
// admin's interface language, with the stems of its diaries' languages (docs/design.md 6.3), and its children's hits.
// One family per step; the families.settings.tags_seeded flag is the progress, so a stopped job resumes with the next
// family and a family that deleted its tags never gets them back. It sends nothing and adds nothing to any feed.

type Tx = Parameters<BackgroundJob['step']>[0];
type Cursor = { family: string };

export const seedTagsJob: BackgroundJob<Cursor> = {
  id: 'seed-family-tags',
  async step(tx: Tx) {
    const [next] = await tx
      .select({ id: families.id })
      .from(families)
      .where(sql`not (${families.settings} ? 'tags_seeded')`)
      .orderBy(asc(families.id))
      .limit(1);
    if (!next) return { cursor: null, done: 0 };
    await seedFamilyTags(tx, next.id, { lang: await familyLanguage(tx, next.id) });
    await recomputeFamilyTags(tx, next.id);
    return { cursor: { family: next.id }, done: 1 };
  },
};
