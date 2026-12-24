-- Existing five-slot rows and their delivery foreign keys stay in place.
ALTER TABLE social_publish_items ADD COLUMN extra_slot INTEGER NOT NULL DEFAULT 0 CHECK(extra_slot=0 OR (extra_slot>5 AND slot=1));
--> statement-breakpoint
CREATE UNIQUE INDEX social_publish_slot_guard ON social_publish_items(brand_id,topic_date,slot,extra_slot);
--> statement-breakpoint
DROP INDEX social_publish_daily_topic_unique;
--> statement-breakpoint
CREATE UNIQUE INDEX social_publish_daily_topic_unique ON social_publish_items(brand_id,topic_date,slot,extra_slot);
--> statement-breakpoint
DROP INDEX social_publish_slot_guard;
