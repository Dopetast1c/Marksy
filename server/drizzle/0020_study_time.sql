ALTER TABLE "users" ADD COLUMN "last_open_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "lesson_prep" ADD COLUMN "opened_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "lesson_prep_student_done_idx" ON "lesson_prep" USING btree ("student_id","done_at");--> statement-breakpoint
CREATE UNIQUE INDEX "study_sessions_one_open" ON "study_sessions" USING btree ("student_id") WHERE "study_sessions"."ended_at" is null;