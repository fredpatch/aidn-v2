-- Separate from enum addition: PostgreSQL must commit a new enum value before use.
DROP INDEX "phase_closure_circuits_phase_idx";
--> statement-breakpoint
CREATE UNIQUE INDEX "phase_closure_circuits_phase_idx" ON "phase_closure_circuits" USING btree ("phase_id") WHERE "status" <> 'cancelled';
--> statement-breakpoint
ALTER TABLE "phase_closure_circuits" DROP CONSTRAINT "phase_closure_circuits_status_coherent_chk";
--> statement-breakpoint
ALTER TABLE "phase_closure_circuits" ADD CONSTRAINT "phase_closure_circuits_status_coherent_chk" CHECK (
  ("status" = 'cancelled' OR ("signature_sent_at" IS NOT NULL) = ("status" IN ('in_signature_circuit', 'signed_returned')))
  AND ("signed_at" IS NOT NULL) = ("status" = 'signed_returned')
  AND ("signed_document_url" IS NOT NULL) = ("status" = 'signed_returned')
);
