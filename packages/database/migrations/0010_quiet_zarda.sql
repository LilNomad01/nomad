CREATE INDEX "audit_actor_idx" ON "audit_logs" USING btree ("actor","action","created_at");--> statement-breakpoint
CREATE INDEX "chat_created_idx" ON "chat_messages" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "chat_corr_idx" ON "chat_messages" USING btree ("correlation_id");--> statement-breakpoint
CREATE INDEX "events_type_idx" ON "events" USING btree ("type","created_at");--> statement-breakpoint
CREATE INDEX "requests_corr_idx" ON "requests" USING btree ("correlation_id");--> statement-breakpoint
CREATE INDEX "requests_claimed_idx" ON "requests" USING btree ("claimed_by","status");--> statement-breakpoint
CREATE INDEX "tasks_agent_idx" ON "tasks" USING btree ("assigned_agent","status");