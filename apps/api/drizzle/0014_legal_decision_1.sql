CREATE TYPE "public"."legal_decision_status" AS ENUM('awaiting_decision', 'decision_uploaded');--> statement-breakpoint
ALTER TYPE "public"."document_owner_type" ADD VALUE 'legal_decision';--> statement-breakpoint
ALTER TYPE "public"."internal_role" ADD VALUE 'assistant_dj' BEFORE 'dn_agent';--> statement-breakpoint
CREATE TABLE "legal_decision_tasks" (
	"id" serial PRIMARY KEY NOT NULL,
	"request_id" integer NOT NULL,
	"proposal_id" integer NOT NULL,
	"status" "legal_decision_status" DEFAULT 'awaiting_decision' NOT NULL,
	"opened_at" timestamp DEFAULT now() NOT NULL,
	"opened_by" integer NOT NULL,
	"decision_document_url" text,
	"decision_uploaded_at" timestamp,
	"decision_uploaded_by" integer,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "legal_decision_tasks_upload_consistent" CHECK ((
    "legal_decision_tasks"."status" = 'awaiting_decision' AND "legal_decision_tasks"."decision_document_url" IS NULL AND "legal_decision_tasks"."decision_uploaded_at" IS NULL AND "legal_decision_tasks"."decision_uploaded_by" IS NULL
  ) OR (
    "legal_decision_tasks"."status" = 'decision_uploaded' AND "legal_decision_tasks"."decision_document_url" IS NOT NULL AND length(btrim("legal_decision_tasks"."decision_document_url")) > 0
    AND "legal_decision_tasks"."decision_uploaded_at" IS NOT NULL AND "legal_decision_tasks"."decision_uploaded_by" IS NOT NULL
  ))
);
--> statement-breakpoint
ALTER TABLE "legal_decision_tasks" ADD CONSTRAINT "legal_decision_tasks_request_id_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "legal_decision_tasks" ADD CONSTRAINT "legal_decision_tasks_opened_by_users_id_fk" FOREIGN KEY ("opened_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "legal_decision_tasks" ADD CONSTRAINT "legal_decision_tasks_decision_uploaded_by_users_id_fk" FOREIGN KEY ("decision_uploaded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "dossier_team_proposals_id_request_idx" ON "dossier_team_proposals" USING btree ("id","request_id");--> statement-breakpoint
ALTER TABLE "legal_decision_tasks" ADD CONSTRAINT "legal_decision_tasks_proposal_request_fk" FOREIGN KEY ("proposal_id","request_id") REFERENCES "public"."dossier_team_proposals"("id","request_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "legal_decision_tasks_request_idx" ON "legal_decision_tasks" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX "legal_decision_tasks_proposal_idx" ON "legal_decision_tasks" USING btree ("proposal_id");--> statement-breakpoint
CREATE INDEX "legal_decision_tasks_status_opened_idx" ON "legal_decision_tasks" USING btree ("status","opened_at");
