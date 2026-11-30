ALTER TYPE "public"."document_owner_type" ADD VALUE 'inspection_supervision_report';--> statement-breakpoint
ALTER TYPE "public"."document_owner_type" ADD VALUE 'inspection_fnc';--> statement-breakpoint
CREATE TABLE "inspection_fncs" (
	"id" serial PRIMARY KEY NOT NULL,
	"result_package_id" integer NOT NULL,
	"client_creation_id" uuid NOT NULL,
	"business_reference" varchar(100),
	"description" text NOT NULL,
	"document_version_id" integer,
	"created_by_user_id" integer NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "inspection_fncs_package_creation_key" UNIQUE("result_package_id","client_creation_id"),
	CONSTRAINT "inspection_fncs_business_reference_chk" CHECK ("inspection_fncs"."business_reference" IS NULL OR ("inspection_fncs"."business_reference" = btrim("inspection_fncs"."business_reference") AND "inspection_fncs"."business_reference" ~ '[^[:space:]]' AND char_length("inspection_fncs"."business_reference") <= 100)),
	CONSTRAINT "inspection_fncs_description_chk" CHECK ("inspection_fncs"."description" = btrim("inspection_fncs"."description") AND "inspection_fncs"."description" ~ '[^[:space:]]' AND char_length("inspection_fncs"."description") <= 4000)
);
--> statement-breakpoint
ALTER TABLE "inspection_fncs" ADD CONSTRAINT "inspection_fncs_result_package_id_inspection_result_packages_id_fk" FOREIGN KEY ("result_package_id") REFERENCES "public"."inspection_result_packages"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_fncs" ADD CONSTRAINT "inspection_fncs_document_version_id_document_versions_id_fk" FOREIGN KEY ("document_version_id") REFERENCES "public"."document_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_fncs" ADD CONSTRAINT "inspection_fncs_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "inspection_fncs_document_version_idx" ON "inspection_fncs" USING btree ("document_version_id");--> statement-breakpoint
CREATE INDEX "inspection_fncs_package_idx" ON "inspection_fncs" USING btree ("result_package_id");