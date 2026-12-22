import { asc, gt } from 'drizzle-orm';
import { families } from '../db/schema';
import { recomputeFamilyTags } from '../family/tags';
import type { BackgroundJob } from './runner';

// The one-time job of 1.2.2: every family's tag hits matched again with the code of this release. Stored hits are
// otherwise recomputed only after a sync, a tag change or a lesson that will not take place (family/tags.ts), so a
// change of how a diary shows homework (manifest homeworkSemantics, 1.2.1) left the old hits in place until the
// next school-day read. One family per step, in id order; the cursor is the last family done. It sends nothing:
// tags never notify.

type Tx = Parameters<BackgroundJob['step']>[0];
type Cursor = { family: string };

export const recomputeTagsJob: BackgroundJob<Cursor> = {
  id: 'recompute-tag-hits-1.2.2',
  async step(tx: Tx, cursor) {
    const [next] = await tx
      .select({ id: families.id })
      .from(families)
      .where(cursor ? gt(families.id, cursor.family) : undefined)
      .orderBy(asc(families.id))
      .limit(1);
    if (!next) return { cursor: null, done: 0 };
    await recomputeFamilyTags(tx, next.id);
    return { cursor: { family: next.id }, done: 1 };
  },
};
