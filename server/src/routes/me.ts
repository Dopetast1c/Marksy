import { capabilities, gradingScale, schoolWeekStart, weekStartPref, weekStartPrefOf } from '@marksy/core';
import { getProvider } from '@marksy/registry';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/client';
import { families, familyStudents, memberships, students, userFiles, userStudentAccess, users } from '../db/schema';
import { childName } from '../family/children';
import type { Auth } from '../http/context';
import { HttpError } from '../http/errors';
import { registry } from '../openapi';
import { avatarOf, avatarOut } from '../students/avatar';
import { appearanceOf, appearanceOut } from '../family/appearance';
import { schoolCaps, schoolTermRows } from '../students/context';
import { studentScale } from '../students/scale';
import { localTime } from '../sync/time';

// Who is signed in and what they may see (docs/design.md 9, GET /api/auth/me): the person, their families, the current
// one, and the children they see there, each with provider, school, capabilities and grading scale, so the app needs
// no other call to decide what to show (useCapabilities, useScale).

const role = z.enum(['admin', 'parent', 'student']);

export const studentSummary = registry.register(
  'StudentSummary',
  z.object({
    id: z.string(),
    name: z.string(),
    classLabel: z.string().nullable(),
    grade: z.number().nullable(),
    schoolLabel: z.string().nullable(),
    timezone: z.string(),
    providerId: z.string(),
    capabilities,
    /**
     * What "As at school" (look.weekStart.school) means for this child, 0 = Sunday: the diary's calendar, else the
     * person's locale (D66)
     */
    schoolWeekStart: z.number(),
    /** null: a year without marks (ux-principles D49) */
    gradingScale: gradingScale.nullable(),
    /** traits or a photo; null: the neutral look until the family sets one */
    avatar: avatarOut,
  }),
);

export const meResponse = registry.register(
  'Me',
  z.object({
    user: z.object({
      id: z.string(),
      login: z.string(),
      displayName: z.string(),
      locale: z.string(),
      timezone: z.string().nullable(),
      uiMode: z.enum(['full', 'simple']),
      /**
       * The person's own "Tips" switch (more.guidance; users.settings.guidance); advice shows when the family's is on
       * too
       */
      guidance: z.boolean(),
      /** Appearance (look.title, 5.6a): personal, applied on every device the person signs in on */
      appearance: appearanceOut,
      /**
       * The first day of the week (look.weekStart; users.settings.weekStart, D66): 'school' follows the child's diary,
       * else a day, 0 = Sunday. Personal; the school's days and weekend stay the school's.
       */
      weekStart: weekStartPref,
    }),
    memberships: z.array(z.object({ familyId: z.string(), familyName: z.string(), role })),
    family: z.object({ id: z.string(), name: z.string(), role }).nullable(),
    students: z.array(studentSummary),
  }),
);

/** The children a person sees in a family: an active link and their own access */
export async function visibleStudents(db: Db, userId: string, familyId: string) {
  return db
    .select({ student: students })
    .from(userStudentAccess)
    .innerJoin(students, eq(students.id, userStudentAccess.studentId))
    .innerJoin(
      familyStudents,
      and(
        eq(familyStudents.familyId, userStudentAccess.familyId),
        eq(familyStudents.studentId, userStudentAccess.studentId),
        eq(familyStudents.status, 'active'),
      ),
    )
    .where(and(eq(userStudentAccess.userId, userId), eq(userStudentAccess.familyId, familyId)))
    .orderBy(asc(students.fullName));
}

export async function buildMe(
  db: Db,
  auth: Pick<Auth, 'userId' | 'familyId'>,
  /** the app's clock: which school year's terms name the periods */
  now: Date = new Date(),
): Promise<z.infer<typeof meResponse>> {
  const [user] = await db.select().from(users).where(eq(users.id, auth.userId));
  const [ownWallpaper] = await db
    .select({ id: userFiles.id })
    .from(userFiles)
    .where(and(eq(userFiles.userId, auth.userId), eq(userFiles.kind, 'wallpaper')))
    .limit(1);
  if (!user) throw new HttpError(401, 'unauthorized', 'Sign in first');
  const rows = await db
    .select({ familyId: memberships.familyId, familyName: families.name, role: memberships.role })
    .from(memberships)
    .innerJoin(families, eq(families.id, memberships.familyId))
    .where(eq(memberships.userId, auth.userId))
    .orderBy(asc(memberships.createdAt));
  const current = rows.find((r) => r.familyId === auth.familyId) ?? null;
  const kids = current ? await visibleStudents(db, auth.userId, current.familyId) : [];
  const summaries = [];
  for (const { student } of kids) {
    const manifest = getProvider(student.providerId)?.manifest;
    if (!manifest) continue;
    const timezone = student.timezone ?? manifest.timezone;
    summaries.push({
      id: student.id,
      name: childName(student),
      classLabel: student.classLabel,
      grade: student.grade,
      schoolLabel: student.schoolLabel,
      timezone,
      providerId: student.providerId,
      // the kind of term is the school's own (Term.kind), never assumed from the diary system
      capabilities: schoolCaps(
        manifest.capabilities,
        await schoolTermRows(db, student.id, localTime(now, timezone).date),
      ),
      schoolWeekStart: schoolWeekStart(manifest.calendar, user.locale),
      gradingScale: await studentScale(db, student.id),
      avatar: avatarOf(student.avatar, student.id),
    });
  }
  return {
    user: {
      id: user.id,
      login: user.login,
      displayName: user.displayName,
      locale: user.locale,
      timezone: user.timezone,
      uiMode: user.uiMode,
      guidance: user.settings.guidance !== false,
      appearance: appearanceOf(user.settings, ownWallpaper?.id ?? null),
      weekStart: weekStartPrefOf(user.settings.weekStart),
    },
    memberships: rows,
    family: current ? { id: current.familyId, name: current.familyName, role: current.role } : null,
    students: summaries,
  };
}
