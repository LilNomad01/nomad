CREATE TABLE "spatial_presentations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"scene" jsonb NOT NULL,
	"script" jsonb NOT NULL,
	"status" text DEFAULT 'loading' NOT NULL,
	"step" integer DEFAULT 0 NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"leader" text,
	"leader_in_call" boolean DEFAULT false NOT NULL,
	"leader_seen_at" timestamp with time zone,
	"camera" jsonb,
	"problem" text,
	"control" jsonb DEFAULT '{"seq":0,"action":"start"}'::jsonb NOT NULL,
	"request_id" uuid,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
