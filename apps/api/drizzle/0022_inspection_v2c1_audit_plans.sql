ALTER TYPE "public"."document_owner_type" ADD VALUE 'inspection_audit_plan';--> statement-breakpoint
CREATE TABLE "inspection_audit_plans" (
	"id" serial PRIMARY KEY NOT NULL,
	"phase_id" integer NOT NULL,
	"version_number" integer NOT NULL,
	"document_version_id" integer NOT NULL,
	"planned_start_at" timestamp NOT NULL,
	"planned_end_at" timestamp,
	"location" text NOT NULL,
	"scope" text NOT NULL,
	"assigned_inspector_id" integer NOT NULL,
	"uploaded_by" integer NOT NULL,
	"uploaded_at" timestamp DEFAULT now() NOT NULL,
	"applicant_status" text DEFAULT 'pending_response' NOT NULL,
	"applicant_comment" text,
	"responded_by_applicant_id" integer,
	"responded_at" timestamp,
	"superseded_at" timestamp,
	"site_visit_id" integer,
	CONSTRAINT "inspection_audit_plans_version_positive_chk" CHECK ("inspection_audit_plans"."version_number" > 0),
	CONSTRAINT "inspection_audit_plans_period_chk" CHECK ("inspection_audit_plans"."planned_end_at" IS NULL OR "inspection_audit_plans"."planned_end_at" > "inspection_audit_plans"."planned_start_at"),
	CONSTRAINT "inspection_audit_plans_location_chk" CHECK ("inspection_audit_plans"."location" ~ '[^[:space:]]' AND char_length("inspection_audit_plans"."location") <= 500),
	CONSTRAINT "inspection_audit_plans_scope_chk" CHECK ("inspection_audit_plans"."scope" ~ '[^[:space:]]' AND char_length("inspection_audit_plans"."scope") <= 4000),
	CONSTRAINT "inspection_audit_plans_status_chk" CHECK ("inspection_audit_plans"."applicant_status" IN ('pending_response', 'confirmed', 'revision_requested')),
	CONSTRAINT "inspection_audit_plans_response_shape_chk" CHECK ((
      ("inspection_audit_plans"."applicant_status" = 'pending_response'
        AND "inspection_audit_plans"."applicant_comment" IS NULL AND "inspection_audit_plans"."responded_by_applicant_id" IS NULL
        AND "inspection_audit_plans"."responded_at" IS NULL AND "inspection_audit_plans"."site_visit_id" IS NULL)
      OR ("inspection_audit_plans"."applicant_status" = 'confirmed'
        AND "inspection_audit_plans"."applicant_comment" IS NULL AND "inspection_audit_plans"."responded_by_applicant_id" IS NOT NULL
        AND "inspection_audit_plans"."responded_at" IS NOT NULL AND "inspection_audit_plans"."site_visit_id" IS NOT NULL)
      OR ("inspection_audit_plans"."applicant_status" = 'revision_requested'
        AND "inspection_audit_plans"."applicant_comment" IS NOT NULL AND "inspection_audit_plans"."applicant_comment" ~ '[^[:space:]]'
        AND char_length("inspection_audit_plans"."applicant_comment") <= 2000
        AND "inspection_audit_plans"."responded_by_applicant_id" IS NOT NULL AND "inspection_audit_plans"."responded_at" IS NOT NULL
        AND "inspection_audit_plans"."site_visit_id" IS NULL)
    ))
);
--> statement-breakpoint
ALTER TABLE "inspection_audit_plans" ADD CONSTRAINT "inspection_audit_plans_phase_id_phases_id_fk" FOREIGN KEY ("phase_id") REFERENCES "public"."phases"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_audit_plans" ADD CONSTRAINT "inspection_audit_plans_document_version_id_document_versions_id_fk" FOREIGN KEY ("document_version_id") REFERENCES "public"."document_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_audit_plans" ADD CONSTRAINT "inspection_audit_plans_assigned_inspector_id_users_id_fk" FOREIGN KEY ("assigned_inspector_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_audit_plans" ADD CONSTRAINT "inspection_audit_plans_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_audit_plans" ADD CONSTRAINT "inspection_audit_plans_responded_by_applicant_id_applicants_id_fk" FOREIGN KEY ("responded_by_applicant_id") REFERENCES "public"."applicants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_audit_plans" ADD CONSTRAINT "inspection_audit_plans_site_visit_id_meetings_id_fk" FOREIGN KEY ("site_visit_id") REFERENCES "public"."meetings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "inspection_audit_plans_phase_version_idx" ON "inspection_audit_plans" USING btree ("phase_id","version_number");--> statement-breakpoint
CREATE UNIQUE INDEX "inspection_audit_plans_one_active_phase_idx" ON "inspection_audit_plans" USING btree ("phase_id") WHERE "inspection_audit_plans"."superseded_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "inspection_audit_plans_document_version_idx" ON "inspection_audit_plans" USING btree ("document_version_id");--> statement-breakpoint
CREATE UNIQUE INDEX "inspection_audit_plans_site_visit_idx" ON "inspection_audit_plans" USING btree ("site_visit_id") WHERE "inspection_audit_plans"."site_visit_id" IS NOT NULL;