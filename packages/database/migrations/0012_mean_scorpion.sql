CREATE TABLE "queue_polls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agent_slug" text NOT NULL,
	"session_key" text NOT NULL,
	"tool" text NOT NULL,
	"found" integer DEFAULT 0 NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "lease_session" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "seen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "evidence" text;--> statement-breakpoint
CREATE INDEX "queue_polls_agent_at" ON "queue_polls" USING btree ("agent_slug","at");