CREATE TABLE "spatial_commands" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"command" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"result" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"done_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "spatial_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"fingerprint" text NOT NULL,
	"part" text NOT NULL,
	"point" jsonb NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "spatial_state" (
	"id" text PRIMARY KEY NOT NULL,
	"model_name" text,
	"fingerprint" text,
	"format" text,
	"units" text,
	"parts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"selected" text,
	"exploded" real DEFAULT 0 NOT NULL,
	"source" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "spatial_commands_status" ON "spatial_commands" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "spatial_notes_fp" ON "spatial_notes" USING btree ("fingerprint");