ALTER TABLE "chat_messages" ADD COLUMN "confirmed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN "provider_message_id" text;--> statement-breakpoint
ALTER TABLE "owner_channels" ADD COLUMN "direct_delivery" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "owner_channels" ADD COLUMN "direct_revoked_at" timestamp with time zone;