ALTER TABLE "meetings" DROP CONSTRAINT "meetings_signed_cr_coherent_chk";--> statement-breakpoint
-- Preserve IDs, report/version ownership, negotiation and timestamps. Closed
-- phases stay closed; no missing V2 evidence or validation is fabricated.
UPDATE "meetings" m SET "meeting_type" = 'orientation'
FROM "phases" p WHERE p.id = m.phase_id AND p.phase_code = 'M3' AND m.meeting_type = 'preliminary';--> statement-breakpoint
ALTER TABLE "dossier_team_proposals" ADD COLUMN "proposal_document_url" text;--> statement-breakpoint
ALTER TABLE "dossier_team_proposals" ADD COLUMN "ci_validated_at" timestamp;--> statement-breakpoint
ALTER TABLE "dossier_team_proposals" ADD COLUMN "ci_validated_by" integer;--> statement-breakpoint
ALTER TABLE "legal_decision_tasks" ADD COLUMN "source_dg_circuit_id" integer;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "final_cr_document_url" text;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "final_cr_uploaded_at" timestamp;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "final_cr_uploaded_by" integer;--> statement-breakpoint
ALTER TABLE "dossier_team_proposals" ADD CONSTRAINT "dossier_team_proposals_ci_validated_by_users_id_fk" FOREIGN KEY ("ci_validated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "legal_decision_tasks" ADD CONSTRAINT "legal_decision_tasks_source_dg_circuit_id_dg_circuit_documents_id_fk" FOREIGN KEY ("source_dg_circuit_id") REFERENCES "public"."dg_circuit_documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_final_cr_uploaded_by_users_id_fk" FOREIGN KEY ("final_cr_uploaded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dossier_team_proposals" ADD CONSTRAINT "dossier_team_proposals_ci_coherent" CHECK (("dossier_team_proposals"."ci_validated_at" IS NULL) = ("dossier_team_proposals"."ci_validated_by" IS NULL));--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_final_cr_coherent" CHECK (("meetings"."final_cr_document_url" IS NULL AND "meetings"."final_cr_uploaded_at" IS NULL AND "meetings"."final_cr_uploaded_by" IS NULL) OR ("meetings"."meeting_type" = 'orientation' AND "meetings"."status" = 'held' AND "meetings"."final_cr_document_url" IS NOT NULL AND "meetings"."final_cr_uploaded_at" IS NOT NULL AND "meetings"."final_cr_uploaded_by" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_signed_cr_coherent_chk" CHECK (("meetings"."signed_cr_document_url" IS NULL) = ("meetings"."signed_cr_uploaded_at" IS NULL) AND ("meetings"."signed_cr_document_url" IS NULL OR "meetings"."cr_document_url" IS NOT NULL) AND ("meetings"."signed_cr_document_url" IS NULL OR "meetings"."meeting_type" IN ('orientation', 'formal')));
