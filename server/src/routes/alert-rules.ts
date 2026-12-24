import { and, asc, eq, inArray, notLike } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { alertRules, lessonTags, notificationQueue, users } from '../db/schema';
import type { AppDeps } from '../http/context';
import { memberOf } from '../http/context';
import { HttpError } from '../http/errors';
import { route } from '../http/route';
import { quietHoursOf, ruleCheck } from '../notify/engine';
import { registry } from '../openapi';
import { visibleStudents } from './me';

// Notification settings (docs/design.md 11, 5.6): the person's own rules about each child they see in their current
// family, and their quiet hours. A rule is about one child; "All students" in the editor makes one per child. What a
// condition may say depends on the event; values come from the child's scale in the app, never from here.

const band = z.enum(['critical', 'low', 'good', 'top']);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

const conditions = {
  mark: z.union([
    z.object({ dir: z.literal('any') }),
    z.object({ dir: z.enum(['worse', 'notWorse']), value: z.number() }),
    z.object({ dir: z.literal('band'), band }),
  ]),
  average: z.object({
    dir: z.enum(['down', 'up', 'any']),
    step: z.number().positive(),
    period: z.enum(['week', 'month', 'term', 'year']),
    minMarks: z.number().int().min(1).max(20),
  }),
  tag: z.object({
    presetKeys: z.array(z.string().max(60)).max(30).optional(),
    tags: z.array(z.string().uuid()).max(30).optional(),
    moments: z.array(z.enum(['new', 'before', 'evening', 'saturday'])).min(1),
    daysBefore: z.number().int().min(1).max(14).optional(),
  }),
  homework: z.object({ time: hhmm.optional() }),
  comment: z.object({}),
  changed: z.object({}),
  absence: z.object({}),
  summary: z.object({}),
} as const;
type Event = keyof typeof conditions;
const event = z.enum(Object.keys(conditions) as [Event, ...Event[]]);

function conditionOf(ev: Event, raw: unknown): Record<string, unknown> {
  const parsed = conditions[ev].safeParse(raw ?? {});
  if (!parsed.success) throw new HttpError(400, 'bad_condition', 'The condition does not fit the event');
  return parsed.data as Record<string, unknown>;
}

/** The order of the editor's events (the prototype's EVENTS) and of a mark rule's conditions */
const EVENT_ORDER: Event[] = ['mark', 'comment', 'average', 'changed', 'absence', 'tag', 'homework', 'summary'];
const MARK_ORDER = ['any', 'worse', 'notWorse', 'band'];

const when = z.enum(['now', 'evening', 'weekly']);
const subjectIds = z.array(z.string().uuid()).max(60);

const ruleOut = registry.register(
  'AlertRule',
  z.object({
    id: z.string(),
    studentId: z.string(),
    /** The default it started as (mark.low, absence…); null for a rule the person added */
    presetKey: z.string().nullable(),
    event,
    condition: z.record(z.string(), z.unknown()),
    /** Only these subjects; empty: all */
    subjects: z.array(z.string()),
    when,
    enabled: z.boolean(),
  }),
);

const quietOut = z.object({ on: z.boolean(), from: hhmm, to: hhmm });

const minutes = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

function out(r: typeof alertRules.$inferSelect): z.infer<typeof ruleOut> {
  const subjects = Array.isArray(r.scope.subjects) ? (r.scope.subjects as string[]) : [];
  return {
    id: r.id,
    studentId: r.studentId,
    presetKey: r.presetKey,
    event: r.event,
    condition: r.condition,
    subjects,
    when: r.when,
    enabled: r.enabled,
  };
}

export function alertRuleRoutes(deps: AppDeps): Router {
  const r = Router();
  const now = () => deps.now?.() ?? new Date();

  /** The children this person sees in their current family (design.md 7.1) */
  const seen = async (userId: string, familyId: string) =>
    (await visibleStudents(deps.db, userId, familyId)).map((s) => s.student.id);

  /** A tag rule names only its own family's tags (matching is scoped anyway; this keeps a foreign id out of the row) */
  async function ownTags(familyId: string, condition: Record<string, unknown>) {
    const ids = Array.isArray(condition.tags) ? [...new Set(condition.tags as string[])] : [];
    if (!ids.length) return;
    const found = await deps.db
      .select({ id: lessonTags.id })
      .from(lessonTags)
      .where(and(eq(lessonTags.familyId, familyId), inArray(lessonTags.id, ids)));
    if (found.length !== ids.length) throw new HttpError(400, 'bad_condition', 'The condition does not fit the event');
  }

  async function ruleOf(userId: string, familyId: string, id: string) {
    const ids = await seen(userId, familyId);
    const [rule] = ids.length
      ? await deps.db
          .select()
          .from(alertRules)
          .where(
            and(
              eq(alertRules.id, id),
              eq(alertRules.userId, userId),
              eq(alertRules.familyId, familyId),
              inArray(alertRules.studentId, ids),
            ),
          )
      : [];
    if (!rule) throw new HttpError(404, 'not_found', 'No such rule');
    return rule;
  }

  route(
    r,
    {
      method: 'get',
      path: '/api/notifications/settings',
      summary: 'Notification settings (notify.settings.title): the person’s rules about each child, and quiet hours',
      tags: ['notifications'],
      access: 'member',
      response: z.object({ rules: z.array(ruleOut), quietHours: quietOut }),
    },
    async (req) => {
      const me = memberOf(req);
      const ids = await seen(me.userId, me.familyId);
      const rows = ids.length
        ? await deps.db
            .select()
            .from(alertRules)
            .where(
              and(
                eq(alertRules.userId, me.userId),
                eq(alertRules.familyId, me.familyId),
                inArray(alertRules.studentId, ids),
              ),
            )
            .orderBy(asc(alertRules.updatedAt), asc(alertRules.id))
        : [];
      const [user] = await deps.db.select({ settings: users.settings }).from(users).where(eq(users.id, me.userId));
      const q = quietHoursOf(user?.settings ?? {});
      // children in the order the person sees them; each child's rules by event, as the editor lists them, so a row
      // never moves when it is switched
      const order = new Map(ids.map((id, i) => [id, i]));
      const rank = (r: typeof alertRules.$inferSelect) =>
        EVENT_ORDER.indexOf(r.event) * 10 + MARK_ORDER.indexOf(String(r.condition.dir ?? 'any'));
      rows.sort(
        (a, b) => order.get(a.studentId)! - order.get(b.studentId)! || rank(a) - rank(b) || a.id.localeCompare(b.id),
      );
      return { rules: rows.map(out), quietHours: { on: q.on, from: minutes(q.from), to: minutes(q.to) } };
    },
  );

  route(
    r,
    {
      method: 'patch',
      path: '/api/notifications/quiet-hours',
      summary: 'Quiet hours (notify.quiet.title): what comes in them waits for their end',
      tags: ['notifications'],
      access: 'member',
      body: z.object({ on: z.boolean().optional(), from: hhmm.optional(), to: hhmm.optional() }),
      response: quietOut,
    },
    async (req, { body }) => {
      const me = memberOf(req);
      const [user] = await deps.db.select({ settings: users.settings }).from(users).where(eq(users.id, me.userId));
      const q = quietHoursOf(user?.settings ?? {});
      const next = { on: body.on ?? q.on, from: body.from ?? minutes(q.from), to: body.to ?? minutes(q.to) };
      await deps.db
        .update(users)
        .set({ settings: { ...(user?.settings ?? {}), quietHours: next } })
        .where(eq(users.id, me.userId));
      return next;
    },
  );

  route(
    r,
    {
      method: 'post',
      path: '/api/notifications/rules',
      summary: 'A new rule (notify.rule.create), one per child named',
      tags: ['notifications'],
      access: 'member',
      body: z.object({
        studentIds: z.array(z.string().uuid()).min(1).max(20),
        event,
        condition: z.record(z.string(), z.unknown()).optional(),
        subjects: subjectIds.optional(),
        when: when.optional(),
        enabled: z.boolean().optional(),
      }),
      status: 201,
      response: z.object({ rules: z.array(ruleOut) }),
      errors: { 400: 'The condition does not fit the event', 404: 'A child this person does not see' },
    },
    async (req, { body }) => {
      const me = memberOf(req);
      const ids = await seen(me.userId, me.familyId);
      if (body.studentIds.some((id) => !ids.includes(id))) throw new HttpError(404, 'not_found', 'No such child');
      const condition = conditionOf(body.event, body.condition);
      await ownTags(me.familyId, condition);
      const rows = await deps.db
        .insert(alertRules)
        .values(
          [...new Set(body.studentIds)].map((studentId) => ({
            userId: me.userId,
            familyId: me.familyId,
            studentId,
            event: body.event,
            condition,
            scope: { students: studentId, subjects: body.subjects ?? [] },
            when: body.event === 'summary' ? ('weekly' as const) : (body.when ?? 'now'),
            enabled: body.enabled ?? true,
            updatedAt: now(),
          })),
        )
        .returning();
      return { rules: rows.map(out) };
    },
  );

  route(
    r,
    {
      method: 'post',
      path: '/api/notifications/rules/check',
      summary: 'Check on data (notify.check.title): how often a draft rule would have fired over two weeks',
      tags: ['notifications'],
      access: 'member',
      body: z.object({
        studentId: z.string().uuid(),
        event,
        condition: z.record(z.string(), z.unknown()).optional(),
        subjects: subjectIds.optional(),
      }),
      response: z.object({ count: z.number().int(), lines: z.array(z.string()) }),
      errors: { 400: 'The condition does not fit the event', 404: 'A child this person does not see' },
    },
    async (req, { body }) => {
      const me = memberOf(req);
      const ids = await seen(me.userId, me.familyId);
      if (!ids.includes(body.studentId)) throw new HttpError(404, 'not_found', 'No such child');
      const condition = conditionOf(body.event, body.condition);
      return ruleCheck(
        deps.db,
        body.studentId,
        { event: body.event, condition, subjects: body.subjects ?? [] },
        now(),
        me.familyId,
        me.userId,
      );
    },
  );

  route(
    r,
    {
      method: 'patch',
      path: '/api/notifications/rules/:rid',
      summary: 'Changes a rule: on or off, its condition, subjects or moment',
      tags: ['notifications'],
      access: 'member',
      params: z.object({ rid: z.string().uuid() }),
      body: z.object({
        enabled: z.boolean().optional(),
        condition: z.record(z.string(), z.unknown()).optional(),
        subjects: subjectIds.optional(),
        when: when.optional(),
      }),
      response: ruleOut,
      errors: { 400: 'The condition does not fit the event', 404: 'No such rule' },
    },
    async (req, { params, body }) => {
      const me = memberOf(req);
      const rule = await ruleOf(me.userId, me.familyId, params.rid);
      const condition = body.condition !== undefined ? conditionOf(rule.event, body.condition) : undefined;
      if (condition) await ownTags(me.familyId, condition);
      const [row] = await deps.db
        .update(alertRules)
        .set({
          ...(body.enabled !== undefined && { enabled: body.enabled }),
          ...(condition && { condition }),
          ...(body.subjects !== undefined && { scope: { ...rule.scope, subjects: body.subjects } }),
          ...(body.when !== undefined && rule.event !== 'summary' && { when: body.when }),
          updatedAt: now(),
        })
        .where(eq(alertRules.id, rule.id))
        .returning();
      // what a rule switched off had matched does not come later; a tag rule's moments ahead follow its new condition
      // (the next tick queues them again). An "as soon as it appears" waiting for the end of quiet hours stays: no
      // tick queues it again, and delivery drops it when its hit, tag or lesson is gone.
      const retimed = rule.event === 'tag' && (body.condition !== undefined || body.subjects !== undefined);
      if (body.enabled === false) await deps.db.delete(notificationQueue).where(eq(notificationQueue.ruleId, rule.id));
      else if (retimed)
        await deps.db
          .delete(notificationQueue)
          .where(and(eq(notificationQueue.ruleId, rule.id), notLike(notificationQueue.eventKey, 'tag:%:new')));
      return out(row!);
    },
  );

  route(
    r,
    {
      method: 'delete',
      path: '/api/notifications/rules/:rid',
      summary: 'Deletes a rule (notify.rule.delete)',
      tags: ['notifications'],
      access: 'member',
      params: z.object({ rid: z.string().uuid() }),
      status: 204,
      response: null,
      errors: { 404: 'No such rule' },
    },
    async (req, { params }) => {
      const me = memberOf(req);
      const rule = await ruleOf(me.userId, me.familyId, params.rid);
      await deps.db.transaction(async (tx) => {
        await tx.delete(notificationQueue).where(eq(notificationQueue.ruleId, rule.id));
        await tx.delete(alertRules).where(eq(alertRules.id, rule.id));
      });
    },
  );

  return r;
}
