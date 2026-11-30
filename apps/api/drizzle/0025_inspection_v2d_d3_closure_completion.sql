ALTER TYPE "public"."document_owner_type" ADD VALUE 'inspection_closure_meeting_cr';--> statement-breakpoint
ALTER TYPE "public"."document_owner_type" ADD VALUE 'inspection_closure_meeting_cr_signed';--> statement-breakpoint
ALTER TABLE "inspection_result_packages" ADD COLUMN "closure_prepared_document_version_id" integer;--> statement-breakpoint
ALTER TABLE "inspection_result_packages" ADD COLUMN "closure_signed_document_version_id" integer;--> statement-breakpoint
ALTER TABLE "inspection_result_packages" ADD CONSTRAINT "inspection_result_packages_closure_prepared_document_version_id_document_versions_id_fk" FOREIGN KEY ("closure_prepared_document_version_id") REFERENCES "public"."document_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_result_packages" ADD CONSTRAINT "inspection_result_packages_closure_signed_document_version_id_document_versions_id_fk" FOREIGN KEY ("closure_signed_document_version_id") REFERENCES "public"."document_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "inspection_result_packages_closure_prepared_document_idx" ON "inspection_result_packages" USING btree ("closure_prepared_document_version_id");--> statement-breakpoint
CREATE UNIQUE INDEX "inspection_result_packages_closure_signed_document_idx" ON "inspection_result_packages" USING btree ("closure_signed_document_version_id");--> statement-breakpoint
ALTER TABLE "inspection_result_packages" ADD CONSTRAINT "inspection_result_packages_closure_documents_chk" CHECK ((
    "inspection_result_packages"."closure_signed_document_version_id" IS NULL
    OR ("inspection_result_packages"."closure_prepared_document_version_id" IS NOT NULL
      AND "inspection_result_packages"."closure_signed_document_version_id" <> "inspection_result_packages"."closure_prepared_document_version_id")
  ));