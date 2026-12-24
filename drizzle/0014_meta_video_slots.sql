ALTER TABLE social_publish_items ADD COLUMN slot INTEGER NOT NULL DEFAULT 1 CHECK(slot BETWEEN 1 AND 5);
--> statement-breakpoint
CREATE UNIQUE INDEX social_publish_slot_guard ON social_publish_items(brand_id,topic_date,slot);
--> statement-breakpoint
DROP INDEX social_publish_daily_topic_unique;
--> statement-breakpoint
CREATE UNIQUE INDEX social_publish_daily_topic_unique ON social_publish_items(brand_id,topic_date,slot);
--> statement-breakpoint
DROP INDEX social_publish_slot_guard;
--> statement-breakpoint
ALTER TABLE social_publish_items ADD COLUMN video_hash TEXT;
--> statement-breakpoint
CREATE UNIQUE INDEX social_publish_daily_video_unique ON social_publish_items(brand_id,topic_date,video_hash);
