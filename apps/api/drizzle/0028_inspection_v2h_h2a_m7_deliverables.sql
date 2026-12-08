CREATE TYPE "public"."m7_deliverable_applicability" AS ENUM('required', 'not_applicable');--> statement-breakpoint
CREATE TYPE "public"."m7_deliverable_type" AS ENUM('responsible_manager_acceptance', 'maintenance_manager_acceptance', 'sms_manager_acceptance', 'quality_manager_acceptance', 'mpm_acceptance', 'quality_manual_acceptance', 'quality_manual_approval', 'capability_list_approval');--> statement-breakpoint
ALTER TYPE "public"."document_owner_type" ADD VALUE 'm7_document_deliverable';--> statement-breakpoint
CREATE TABLE "m7_document_deliverables" (
	"id" serial PRIMARY KEY NOT NULL,
	"phase_id" integer NOT NULL,
	"request_id" integer NOT NULL,
	"deliverable_type" "m7_deliverable_type" NOT NULL,
	"applicability" "m7_deliverable_applicability",
	"applicability_reason" text,
	"applicability_decided_by_user_id" integer,
	"applicability_decided_at" timestamp,
	"current_document_version_id" integer,
	"finalized_by_user_id" integer,
	"finalized_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "m7_document_deliverables_always_required_chk" CHECK ("m7_document_deliverables"."deliverable_type" NOT IN ('responsible_manager_acceptance', 'maintenance_manager_acceptance', 'sms_manager_acceptance', 'quality_manager_acceptance', 'mpm_acceptance') OR "m7_document_deliverables"."applicability" = 'required'),
	CONSTRAINT "m7_document_deliverables_reason_chk" CHECK ((
    ("m7_document_deliverables"."applicability" IS DISTINCT FROM 'not_applicable' AND "m7_document_deliverables"."applicability_reason" IS NULL)
    OR ("m7_document_deliverables"."applicability" = 'not_applicable' AND "m7_document_deliverables"."applicability_reason" IS NOT NULL
      AND "m7_document_deliverables"."applicability_reason" = btrim("m7_document_deliverables"."applicability_reason") AND "m7_document_deliverables"."applicability_reason" ~ '[^[:space:]]'
      AND char_length("m7_document_deliverables"."applicability_reason") <= 1000
      AND "m7_document_deliverables"."applicability_decided_by_user_id" IS NOT NULL AND "m7_document_deliverables"."applicability_decided_at" IS NOT NULL)
  )),
	CONSTRAINT "m7_document_deliverables_decision_pair_chk" CHECK (("m7_document_deliverables"."applicability_decided_by_user_id" IS NULL) = ("m7_document_deliverables"."applicability_decided_at" IS NULL)),
	CONSTRAINT "m7_document_deliverables_finalized_chk" CHECK ((
    ("m7_document_deliverables"."finalized_at" IS NULL AND "m7_document_deliverables"."finalized_by_user_id" IS NULL)
    OR ("m7_document_deliverables"."finalized_at" IS NOT NULL AND "m7_document_deliverables"."finalized_by_user_id" IS NOT NULL
      AND "m7_document_deliverables"."applicability" = 'required' AND "m7_document_deliverables"."current_document_version_id" IS NOT NULL)
  ))
);
--> statement-breakpoint
ALTER TABLE "m7_document_deliverables" ADD CONSTRAINT "m7_document_deliverables_applicability_decided_by_user_id_users_id_fk" FOREIGN KEY ("applicability_decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "m7_document_deliverables" ADD CONSTRAINT "m7_document_deliverables_current_document_version_id_document_versions_id_fk" FOREIGN KEY ("current_document_version_id") REFERENCES "public"."document_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "m7_document_deliverables" ADD CONSTRAINT "m7_document_deliverables_finalized_by_user_id_users_id_fk" FOREIGN KEY ("finalized_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "m7_document_deliverables" ADD CONSTRAINT "m7_document_deliverables_phase_request_fk" FOREIGN KEY ("phase_id","request_id") REFERENCES "public"."phases"("id","request_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "m7_document_deliverables_phase_type_idx" ON "m7_document_deliverables" USING btree ("phase_id","deliverable_type");--> statement-breakpoint
CREATE INDEX "m7_document_deliverables_request_idx" ON "m7_document_deliverables" USING btree ("request_id");