import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '../db/client';
import { diaryAccounts, familyStudents, studentSources, userStudentAccess } from '../db/schema';

// Which children of the family a member manages (docs/design.md 7.6): the admin, every child of the family; anyone
// else, only the children in their user_student_access. A child kept from a parent is not shown to them in Family, is
// not theirs to invite someone to, and its settings answer 404 like a child the family does not follow.

export interface Manager {
  familyId: string;
  userId: string;
  role: 'admin' | 'parent' | 'student';
}

/** The children this member sees in the family, or null for the admin (every child) */
export async function seenBy(db: Db, m: Manager): Promise<Set<string> | null> {
  if (m.role === 'admin') return null;
  const rows = await db
    .select({ studentId: userStudentAccess.studentId })
    .from(userStudentAccess)
    .where(and(eq(userStudentAccess.familyId, m.familyId), eq(userStudentAccess.userId, m.userId)));
  return new Set(rows.map((r) => r.studentId));
}

export const sees = (seen: Set<string> | null, studentId: string) => seen === null || seen.has(studentId);

/**
 * The children whose access tells a narrowed parent from one who sees every child: the followed and stopped ones, but
 * `except`. A suspended child (no login of the family lists them just now) is left out: someone who joined while the
 * child was away is not narrowed by them. Access to a child is kept while they are away, so they come back to
 * whoever had them.
 */
export async function childrenForAccess(db: Db, familyId: string, except?: string): Promise<string[]> {
  const rows = await db
    .select({ studentId: familyStudents.studentId })
    .from(familyStudents)
    .where(and(eq(familyStudents.familyId, familyId), inArray(familyStudents.status, ['active', 'stopped'])));
  return rows.map((r) => r.studentId).filter((id) => id !== except);
}

/**
 * Every child linked to the family, suspended ones too: what someone who sees every child is given when they join or
 * become admin, so that a child coming back after a login stopped listing them is theirs again without asking.
 */
export async function everyLinkedChild(db: Db, familyId: string): Promise<string[]> {
  const rows = await db
    .select({ studentId: familyStudents.studentId })
    .from(familyStudents)
    .where(eq(familyStudents.familyId, familyId));
  return rows.map((r) => r.studentId);
}

/**
 * Does this member see every child of the family: the admin, or a parent nobody narrowed. Only they decide about a
 * child who is not the family's yet (a child of the family's login whom another family follows, design.md 7.2 step 3):
 * a parent kept from some children does not see such a choice, as they would not see the child afterwards either.
 */
export async function seesEveryChild(db: Db, m: Manager): Promise<boolean> {
  const seen = await seenBy(db, m);
  return seen === null || (await childrenForAccess(db, m.familyId)).every((id) => seen.has(id));
}

/**
 * A diary login kept from this member: it shows children of the family, and every one of them is kept from them. A
 * login that shows none of the family's children yet (only a child to choose about, or none) is kept only from a
 * parent who is narrowed (`everyChild` false): they do not see that choice either.
 */
export function keptLogin(
  seen: Set<string> | null,
  sources: { accountId: string; studentId: string }[],
  linked: Set<string>,
  accountId: string,
  everyChild: boolean,
): boolean {
  if (seen === null) return false;
  const children = sources.filter((s) => s.accountId === accountId && linked.has(s.studentId));
  return children.length === 0 ? !everyChild : !children.some((s) => sees(seen, s.studentId));
}

/** The family's diary logins kept from this member (keptLogin), by id; none for the admin */
export async function keptLogins(db: Db, m: Manager): Promise<Set<string>> {
  const seen = await seenBy(db, m);
  if (seen === null) return new Set();
  const everyChild = (await childrenForAccess(db, m.familyId)).every((id) => seen.has(id));
  const sources = await db
    .select({ accountId: studentSources.diaryAccountId, studentId: studentSources.studentId })
    .from(studentSources)
    .innerJoin(diaryAccounts, eq(diaryAccounts.id, studentSources.diaryAccountId))
    .where(eq(diaryAccounts.familyId, m.familyId));
  const linkedRows = await db
    .select({ studentId: familyStudents.studentId })
    .from(familyStudents)
    .where(eq(familyStudents.familyId, m.familyId));
  const linked = new Set(linkedRows.map((l) => l.studentId));
  return new Set(
    [...new Set(sources.map((s) => s.accountId))].filter((id) => keptLogin(seen, sources, linked, id, everyChild)),
  );
}
