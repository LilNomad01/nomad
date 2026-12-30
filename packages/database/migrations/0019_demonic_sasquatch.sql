ALTER TABLE "spatial_presentations" ADD COLUMN "view" jsonb;--> statement-breakpoint
ALTER TABLE "spatial_presentations" ADD COLUMN "view_rev" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "spatial_presentations" ADD COLUMN "history" jsonb DEFAULT '{"past":[],"future":[]}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "spatial_presentations" ADD COLUMN "view_ack" jsonb;--> statement-breakpoint
ALTER TABLE "spatial_presentations" ADD COLUMN "tree" jsonb;--> statement-breakpoint
ALTER TABLE "spatial_presentations" ADD COLUMN "asks" jsonb DEFAULT '[]'::jsonb NOT NULL;