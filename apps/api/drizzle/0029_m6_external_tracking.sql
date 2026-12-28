CREATE TABLE "inspection_external_tracking" (
	"phase_id" integer PRIMARY KEY NOT NULL,
	"phase_code" "phase_code" DEFAULT 'M6' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"external_reference" text,
	"external_completed_on" date,
	"confirmed_at" timestamp,
	"confirmed_by_user_id" integer,
	"confirmation_note" text,
	CONSTRAINT "inspection_external_tracking_m6_chk" CHECK ("inspection_external_tracking"."phase_code" = 'M6'),
	CONSTRAINT "inspection_external_tracking_confirmation_pair_chk" CHECK (("inspection_external_tracking"."confirmed_at" IS NULL) = ("inspection_external_tracking"."confirmed_by_user_id" IS NULL)),
	CONSTRAINT "inspection_external_tracking_unconfirmed_chk" CHECK ("inspection_external_tracking"."confirmed_at" IS NOT NULL OR ("inspection_external_tracking"."external_reference" IS NULL AND "inspection_external_tracking"."external_completed_on" IS NULL AND "inspection_external_tracking"."confirmation_note" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "inspection_external_tracking" ADD CONSTRAINT "inspection_external_tracking_confirmed_by_user_id_users_id_fk" FOREIGN KEY ("confirmed_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "phases_id_code_idx" ON "phases" USING btree ("id","phase_code");--> statement-breakpoint
ALTER TABLE "inspection_external_tracking" ADD CONSTRAINT "inspection_external_tracking_phase_fk" FOREIGN KEY ("phase_id","phase_code") REFERENCES "public"."phases"("id","phase_code") ON DELETE restrict ON UPDATE no action;
