CREATE TABLE "settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_messages" ADD COLUMN "kind" text DEFAULT 'message' NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_messages" ADD COLUMN "priority" text DEFAULT 'normal' NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_messages" ADD COLUMN "project_id" uuid;--> statement-breakpoint
ALTER TABLE "agent_messages" ADD COLUMN "status" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_messages" ADD COLUMN "coordinator_reply" text;--> statement-breakpoint
ALTER TABLE "agent_messages" ADD COLUMN "processed_by" text;--> statement-breakpoint
ALTER TABLE "agent_messages" ADD COLUMN "processed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "agent_messages" ADD COLUMN "generated_task_id" uuid;--> statement-breakpoint
ALTER TABLE "agent_messages" ADD COLUMN "dedupe_key" text;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "abilities" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "usage_records" ADD COLUMN "purpose" text DEFAULT 'execution' NOT NULL;--> statement-breakpoint
CREATE INDEX "agent_messages_status_idx" ON "agent_messages" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "agent_messages_dedupe_idx" ON "agent_messages" USING btree ("dedupe_key");--> statement-breakpoint
UPDATE "agent_messages" SET "kind" = 'analysis', "status" = 'received' WHERE "to_agent" IN ('chatgpt','openai-dots','nomad-core') AND "from_agent" NOT IN ('chatgpt','openai-dots','nomad-core') AND "from_agent" <> "to_agent";--> statement-breakpoint
UPDATE "usage_records" SET "purpose" = 'conversation' WHERE "agent" = 'nomad-core';
