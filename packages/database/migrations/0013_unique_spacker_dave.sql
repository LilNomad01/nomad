CREATE TABLE "watch_hits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agent_slug" text NOT NULL,
	"origin" text NOT NULL,
	"pending" boolean NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "lease_id" uuid;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "execution_started_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "watch_hits_at" ON "watch_hits" USING btree ("at");--> statement-breakpoint
CREATE INDEX "watch_hits_origin_at" ON "watch_hits" USING btree ("origin","at");