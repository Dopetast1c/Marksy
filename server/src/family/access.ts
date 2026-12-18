import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { userStudentAccess } from '../db/schema';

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
