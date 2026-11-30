CREATE TABLE "inspection_result_packages" (
	"id" serial PRIMARY KEY NOT NULL,
	"phase_id" integer NOT NULL,
	"audit_plan_id" integer NOT NULL,
	"site_visit_id" integer NOT NULL,
	"performed_at" timestamp NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"created_by_user_id" integer NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"completed_at" timestamp,
	CONSTRAINT "inspection_result_packages_revision_chk" CHECK ("inspection_result_packages"."revision" >= 0)
);
--> statement-breakpoint
ALTER TABLE "inspection_audit_plans" ADD CONSTRAINT "inspection_audit_plans_context_key" UNIQUE("id","phase_id","site_visit_id");--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_id_phase_key" UNIQUE("id","phase_id");--> statement-breakpoint
ALTER TABLE "inspection_result_packages" ADD CONSTRAINT "inspection_result_packages_phase_id_phases_id_fk" FOREIGN KEY ("phase_id") REFERENCES "public"."phases"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_result_packages" ADD CONSTRAINT "inspection_result_packages_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_result_packages" ADD CONSTRAINT "inspection_result_packages_plan_context_fk" FOREIGN KEY ("audit_plan_id","phase_id","site_visit_id") REFERENCES "public"."inspection_audit_plans"("id","phase_id","site_visit_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_result_packages" ADD CONSTRAINT "inspection_result_packages_visit_context_fk" FOREIGN KEY ("site_visit_id","phase_id") REFERENCES "public"."meetings"("id","phase_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "inspection_result_packages_phase_idx" ON "inspection_result_packages" USING btree ("phase_id");--> statement-breakpoint
CREATE UNIQUE INDEX "inspection_result_packages_plan_idx" ON "inspection_result_packages" USING btree ("audit_plan_id");--> statement-breakpoint
CREATE UNIQUE INDEX "inspection_result_packages_visit_idx" ON "inspection_result_packages" USING btree ("site_visit_id");
