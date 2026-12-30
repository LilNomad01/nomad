ALTER TABLE "approvals" ADD COLUMN "request_id" uuid;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN "delivered_at" timestamp with time zone;--> statement-breakpoint
UPDATE "chat_messages" SET "delivered_at" = "created_at" WHERE "channel" <> 'app' AND "delivered_at" IS NULL;
