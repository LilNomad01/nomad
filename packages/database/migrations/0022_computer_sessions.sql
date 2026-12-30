CREATE TABLE "computer_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" text NOT NULL,
	"external_id" text,
	"status" text DEFAULT 'starting' NOT NULL,
	"goal" text NOT NULL,
	"agent" text NOT NULL,
	"task_id" uuid,
	"request_id" uuid,
	"activity" text DEFAULT '' NOT NULL,
	"actions" integer DEFAULT 0 NOT NULL,
	"access" jsonb,
	"stream_key" jsonb,
	"stream_host" text,
	"pending_action" jsonb,
	"last_action_at" timestamp with time zone,
	"last_viewed_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"end_reason" text,
	"error" text,
	"cpu_ms" integer DEFAULT 0 NOT NULL,
	"egress_bytes" bigint DEFAULT 0 NOT NULL,
	"usage_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "computer_sessions_status" ON "computer_sessions" USING btree ("status","expires_at");--> statement-breakpoint
CREATE INDEX "computer_sessions_provider" ON "computer_sessions" USING btree ("provider","created_at");