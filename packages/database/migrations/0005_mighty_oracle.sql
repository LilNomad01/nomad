CREATE TABLE "obsidian_notes" (
	"path" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"sha" text NOT NULL,
	"content" text NOT NULL,
	"links" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "obsidian_sync" (
	"id" text PRIMARY KEY NOT NULL,
	"last_run_at" timestamp with time zone,
	"last_ok_at" timestamp with time zone,
	"last_error" text,
	"notes" integer DEFAULT 0 NOT NULL,
	"exported" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE INDEX "obsidian_title_idx" ON "obsidian_notes" USING btree ("title");