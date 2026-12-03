ALTER TYPE "public"."document_owner_type" ADD VALUE 'inspection_m6_closure_courrier';--> statement-breakpoint
ALTER TYPE "public"."document_owner_type" ADD VALUE 'inspection_m6_closure_courrier_signed';--> statement-breakpoint
CREATE UNIQUE INDEX "inspection_result_packages_id_phase_idx" ON "inspection_result_packages" USING btree ("id","phase_id");--> statement-breakpoint
CREATE UNIQUE INDEX "phase_closure_circuits_id_phase_idx" ON "phase_closure_circuits" USING btree ("id","phase_id");--> statement-breakpoint
CREATE TABLE "inspection_m6_closures" (
	"id" serial PRIMARY KEY NOT NULL,
	"phase_id" integer NOT NULL,
	"request_id" integer NOT NULL,
	"result_package_id" integer NOT NULL,
	"closure_circuit_id" integer NOT NULL,
	"official_document_version_id" integer NOT NULL,
	"signed_document_version_id" integer,
	"started_by_user_id" integer NOT NULL,
	"started_at" timestamp DEFAULT now() NOT NULL,
	"completed_by_user_id" integer,
	"completed_at" timestamp,
	"cancelled_by_user_id" integer,
	"cancelled_at" timestamp,
	"cancel_reason" text,
	CONSTRAINT "inspection_m6_closures_circuit_key" UNIQUE("closure_circuit_id"),
	CONSTRAINT "inspection_m6_closures_completion_chk" CHECK ((
    ("inspection_m6_closures"."signed_document_version_id" IS NULL AND "inspection_m6_closures"."completed_by_user_id" IS NULL AND "inspection_m6_closures"."completed_at" IS NULL)
    OR ("inspection_m6_closures"."signed_document_version_id" IS NOT NULL AND "inspection_m6_closures"."completed_by_user_id" IS NOT NULL AND "inspection_m6_closures"."completed_at" IS NOT NULL)
  )),
	CONSTRAINT "inspection_m6_closures_cancellation_chk" CHECK ((
    ("inspection_m6_closures"."cancelled_at" IS NULL AND "inspection_m6_closures"."cancelled_by_user_id" IS NULL AND "inspection_m6_closures"."cancel_reason" IS NULL)
    OR ("inspection_m6_closures"."cancelled_at" IS NOT NULL AND "inspection_m6_closures"."cancelled_by_user_id" IS NOT NULL AND "inspection_m6_closures"."cancel_reason" IS NOT NULL
      AND "inspection_m6_closures"."cancel_reason" = btrim("inspection_m6_closures"."cancel_reason") AND "inspection_m6_closures"."cancel_reason" ~ '[^[:space:]]'
      AND char_length("inspection_m6_closures"."cancel_reason") <= 2000)
  )),
	CONSTRAINT "inspection_m6_closures_not_completed_and_cancelled_chk" CHECK (NOT ("inspection_m6_closures"."completed_at" IS NOT NULL AND "inspection_m6_closures"."cancelled_at" IS NOT NULL)),
	CONSTRAINT "inspection_m6_closures_signed_distinct_chk" CHECK ("inspection_m6_closures"."signed_document_version_id" IS NULL OR "inspection_m6_closures"."signed_document_version_id" <> "inspection_m6_closures"."official_document_version_id")
);
--> statement-breakpoint
ALTER TABLE "inspection_m6_closures" ADD CONSTRAINT "inspection_m6_closures_result_package_id_inspection_result_packages_id_fk" FOREIGN KEY ("result_package_id") REFERENCES "public"."inspection_result_packages"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_m6_closures" ADD CONSTRAINT "inspection_m6_closures_closure_circuit_id_phase_closure_circuits_id_fk" FOREIGN KEY ("closure_circuit_id") REFERENCES "public"."phase_closure_circuits"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_m6_closures" ADD CONSTRAINT "inspection_m6_closures_official_document_version_id_document_versions_id_fk" FOREIGN KEY ("official_document_version_id") REFERENCES "public"."document_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_m6_closures" ADD CONSTRAINT "inspection_m6_closures_signed_document_version_id_document_versions_id_fk" FOREIGN KEY ("signed_document_version_id") REFERENCES "public"."document_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_m6_closures" ADD CONSTRAINT "inspection_m6_closures_started_by_user_id_users_id_fk" FOREIGN KEY ("started_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_m6_closures" ADD CONSTRAINT "inspection_m6_closures_completed_by_user_id_users_id_fk" FOREIGN KEY ("completed_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_m6_closures" ADD CONSTRAINT "inspection_m6_closures_cancelled_by_user_id_users_id_fk" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_m6_closures" ADD CONSTRAINT "inspection_m6_closures_phase_request_fk" FOREIGN KEY ("phase_id","request_id") REFERENCES "public"."phases"("id","request_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_m6_closures" ADD CONSTRAINT "inspection_m6_closures_circuit_phase_fk" FOREIGN KEY ("closure_circuit_id","phase_id") REFERENCES "public"."phase_closure_circuits"("id","phase_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_m6_closures" ADD CONSTRAINT "inspection_m6_closures_package_phase_fk" FOREIGN KEY ("result_package_id","phase_id") REFERENCES "public"."inspection_result_packages"("id","phase_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "inspection_m6_closures_official_document_idx" ON "inspection_m6_closures" USING btree ("official_document_version_id");--> statement-breakpoint
CREATE UNIQUE INDEX "inspection_m6_closures_active_phase_idx" ON "inspection_m6_closures" USING btree ("phase_id") WHERE "inspection_m6_closures"."cancelled_at" IS NULL;--> statement-breakpoint
CREATE INDEX "inspection_m6_closures_phase_idx" ON "inspection_m6_closures" USING btree ("phase_id");
