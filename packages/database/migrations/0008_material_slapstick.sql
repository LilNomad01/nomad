ALTER TABLE "agents" ADD COLUMN "recipients" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "runtime" ADD COLUMN "control" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "runtime" ADD COLUMN "commands" jsonb DEFAULT '{}'::jsonb NOT NULL;