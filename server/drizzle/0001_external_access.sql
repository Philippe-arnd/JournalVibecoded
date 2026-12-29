-- IF NOT EXISTS: a database made by `drizzle-kit push` (CI) already has them.
CREATE TABLE IF NOT EXISTS "activity" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"at" timestamp (3) DEFAULT now() NOT NULL,
	"channel" text NOT NULL,
	"token_id" text,
	"token_name" text,
	"client" text,
	"action" text NOT NULL,
	"date_from" date NOT NULL,
	"date_to" date NOT NULL,
	"count" integer NOT NULL,
	"result_at" timestamp (3),
	"undone_at" timestamp (3),
	"request_key" text
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "apikey" (
	"id" text PRIMARY KEY NOT NULL,
	"config_id" text DEFAULT 'default' NOT NULL,
	"name" text,
	"start" text,
	"reference_id" text NOT NULL,
	"prefix" text,
	"key" text NOT NULL,
	"refill_interval" integer,
	"refill_amount" integer,
	"last_refill_at" timestamp,
	"enabled" boolean DEFAULT true,
	"rate_limit_enabled" boolean DEFAULT true,
	"rate_limit_time_window" integer,
	"rate_limit_max" integer,
	"request_count" integer DEFAULT 0,
	"remaining" integer,
	"last_request" timestamp,
	"expires_at" timestamp,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL,
	"permissions" text,
	"metadata" text
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "deleted_audio" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"deleted_entry_id" uuid NOT NULL,
	"section" text NOT NULL,
	"data" "bytea" NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "deleted_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"entry_date" date NOT NULL,
	"deleted_at" timestamp (3) DEFAULT now() NOT NULL,
	"activity_id" bigint,
	"entry" jsonb
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "entry_versions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"activity_id" bigint NOT NULL,
	"entry_date" date NOT NULL,
	"section" text NOT NULL,
	"content" text
);
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "external_access" boolean DEFAULT false NOT NULL;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "activity" ADD CONSTRAINT "activity_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "apikey" ADD CONSTRAINT "apikey_reference_id_user_id_fk" FOREIGN KEY ("reference_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "deleted_audio" ADD CONSTRAINT "deleted_audio_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "deleted_audio" ADD CONSTRAINT "deleted_audio_deleted_entry_id_deleted_entries_id_fk" FOREIGN KEY ("deleted_entry_id") REFERENCES "public"."deleted_entries"("id") ON DELETE cascade ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "deleted_entries" ADD CONSTRAINT "deleted_entries_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "entry_versions" ADD CONSTRAINT "entry_versions_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "entry_versions" ADD CONSTRAINT "entry_versions_activity_id_activity_id_fk" FOREIGN KEY ("activity_id") REFERENCES "public"."activity"("id") ON DELETE cascade ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "activity_user_id_id_idx" ON "activity" USING btree ("user_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "activity_request_key_idx" ON "activity" USING btree ("user_id","request_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "apikey_reference_id_idx" ON "apikey" USING btree ("reference_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "apikey_key_idx" ON "apikey" USING btree ("key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "deleted_audio_entry_idx" ON "deleted_audio" USING btree ("deleted_entry_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "deleted_entries_user_id_idx" ON "deleted_entries" USING btree ("user_id","deleted_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "entry_versions_day_idx" ON "entry_versions" USING btree ("user_id","entry_date","id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "entry_versions_activity_idx" ON "entry_versions" USING btree ("activity_id");