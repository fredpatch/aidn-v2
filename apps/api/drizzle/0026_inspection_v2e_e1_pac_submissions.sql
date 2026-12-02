ALTER TYPE "public"."document_owner_type" ADD VALUE 'inspection_fnc_pac' BEFORE 'inspection_closure_meeting_cr';--> statement-breakpoint
CREATE TABLE "inspection_fnc_pac_submissions" (
	"id" serial PRIMARY KEY NOT NULL,
	"fnc_id" integer NOT NULL,
	"revision_number" integer NOT NULL,
	"client_submission_id" uuid NOT NULL,
	"document_version_id" integer NOT NULL,
	"submitted_by_applicant_id" integer NOT NULL,
	"submitted_at" timestamp DEFAULT now() NOT NULL,
	"review_decision" text,
	"review_reason" text,
	"reviewed_by_user_id" integer,
	"reviewed_at" timestamp,
	CONSTRAINT "inspection_fnc_pac_submissions_fnc_revision_key" UNIQUE("fnc_id","revision_number"),
	CONSTRAINT "inspection_fnc_pac_submissions_fnc_client_key" UNIQUE("fnc_id","client_submission_id"),
	CONSTRAINT "inspection_fnc_pac_submissions_revision_positive_chk" CHECK ("inspection_fnc_pac_submissions"."revision_number" > 0),
	CONSTRAINT "inspection_fnc_pac_submissions_review_shape_chk" CHECK ((
    ("inspection_fnc_pac_submissions"."review_decision" IS NULL AND "inspection_fnc_pac_submissions"."review_reason" IS NULL AND "inspection_fnc_pac_submissions"."reviewed_by_user_id" IS NULL AND "inspection_fnc_pac_submissions"."reviewed_at" IS NULL)
    OR ("inspection_fnc_pac_submissions"."review_decision" = 'accepted' AND "inspection_fnc_pac_submissions"."review_reason" IS NULL
      AND "inspection_fnc_pac_submissions"."reviewed_by_user_id" IS NOT NULL AND "inspection_fnc_pac_submissions"."reviewed_at" IS NOT NULL)
    OR ("inspection_fnc_pac_submissions"."review_decision" = 'revision_requested'
      AND "inspection_fnc_pac_submissions"."review_reason" IS NOT NULL
      AND "inspection_fnc_pac_submissions"."review_reason" = btrim("inspection_fnc_pac_submissions"."review_reason") AND "inspection_fnc_pac_submissions"."review_reason" ~ '[^[:space:]]'
      AND char_length("inspection_fnc_pac_submissions"."review_reason") <= 2000
      AND "inspection_fnc_pac_submissions"."reviewed_by_user_id" IS NOT NULL AND "inspection_fnc_pac_submissions"."reviewed_at" IS NOT NULL)
  ))
);
--> statement-breakpoint
ALTER TABLE "inspection_fnc_pac_submissions" ADD CONSTRAINT "inspection_fnc_pac_submissions_fnc_id_inspection_fncs_id_fk" FOREIGN KEY ("fnc_id") REFERENCES "public"."inspection_fncs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_fnc_pac_submissions" ADD CONSTRAINT "inspection_fnc_pac_submissions_document_version_id_document_versions_id_fk" FOREIGN KEY ("document_version_id") REFERENCES "public"."document_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_fnc_pac_submissions" ADD CONSTRAINT "inspection_fnc_pac_submissions_submitted_by_applicant_id_applicants_id_fk" FOREIGN KEY ("submitted_by_applicant_id") REFERENCES "public"."applicants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_fnc_pac_submissions" ADD CONSTRAINT "inspection_fnc_pac_submissions_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "inspection_fnc_pac_submissions_document_version_idx" ON "inspection_fnc_pac_submissions" USING btree ("document_version_id");--> statement-breakpoint
CREATE INDEX "inspection_fnc_pac_submissions_fnc_idx" ON "inspection_fnc_pac_submissions" USING btree ("fnc_id");
