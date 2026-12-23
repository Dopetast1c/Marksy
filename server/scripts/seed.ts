import { SEED_TERM_KINDS } from '@marksy/demo-diary';
import type { SeedTermKind } from '@marksy/demo-diary';
import { createDb, migrateDb } from '../src/db/client';
import { DEMO_LOGINS, DEMO_PASSWORD, seedAllowed, seedDemo } from '../src/seed/seed';

// `pnpm db:seed [--reset] [--terms quarter|trimester|semester]`: the fictional demo family with demo logins, for anyone
// without a diary account and for building screens. It never touches another family; --reset replaces only the demo
// family. --terms gives the older child's school trimesters or halves instead of quarters, to see the screens of a
// school that divides its year another way (D65).
const reset = process.argv.includes('--reset');
const termsAt = process.argv.indexOf('--terms');
const termKind = termsAt >= 0 ? process.argv[termsAt + 1] : 'quarter';
if (!SEED_TERM_KINDS.includes(termKind as SeedTermKind)) {
  console.error(`--terms takes one of: ${SEED_TERM_KINDS.join(', ')}`);
  process.exit(2);
}
if (!seedAllowed(process.env.PUBLIC_URL) && !process.argv.includes('--allow-public')) {
  console.error(
    'PUBLIC_URL is a public address: the demo admin has a published password. Use --allow-public to seed anyway.',
  );
  process.exit(2);
}
const db = createDb();
try {
  await migrateDb(db);
  const r = await seedDemo(db, { reset, termKind: termKind as SeedTermKind });
  console.log(r.created ? 'demo family created' : 'demo family already exists (pnpm db:seed --reset replaces it)');
  for (const [table, n] of Object.entries(r.counts)) console.log(`  ${table}: ${n}`);
  console.log(
    `logins: ${DEMO_LOGINS.parent} (parent, admin), ${DEMO_LOGINS.student} (student), ${DEMO_LOGINS.otherParent} (the second family, follows the younger child)`,
  );
  console.log(`password for all three: ${DEMO_PASSWORD}`); // privacy-ok: the published password of the fictional demo family
} finally {
  await db.$client.end();
}
