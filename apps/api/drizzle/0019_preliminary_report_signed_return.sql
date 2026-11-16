-- Only extend the existing report checks; no data rewrite or new document model.
ALTER TABLE "meetings" DROP CONSTRAINT "meetings_signed_cr_coherent_chk";
--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_signed_cr_coherent_chk" CHECK (("meetings"."signed_cr_document_url" IS NULL) = ("meetings"."signed_cr_uploaded_at" IS NULL) AND ("meetings"."signed_cr_document_url" IS NULL OR "meetings"."cr_document_url" IS NOT NULL) AND ("meetings"."signed_cr_document_url" IS NULL OR "meetings"."meeting_type" IN ('orientation', 'preliminary', 'formal')));
--> statement-breakpoint
ALTER TABLE "meetings" DROP CONSTRAINT "meetings_final_cr_coherent";
--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_final_cr_coherent" CHECK (("meetings"."final_cr_document_url" IS NULL AND "meetings"."final_cr_uploaded_at" IS NULL AND "meetings"."final_cr_uploaded_by" IS NULL) OR ("meetings"."meeting_type" IN ('orientation', 'preliminary') AND "meetings"."status" = 'held' AND "meetings"."final_cr_document_url" IS NOT NULL AND "meetings"."final_cr_uploaded_at" IS NOT NULL AND "meetings"."final_cr_uploaded_by" IS NOT NULL AND ("meetings"."meeting_type" <> 'preliminary' OR ("meetings"."cr_document_url" IS NOT NULL AND "meetings"."signed_cr_document_url" IS NOT NULL))));
