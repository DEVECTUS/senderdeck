ALTER TABLE `email_accounts` ADD `paused` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `social_accounts` ADD `paused` integer DEFAULT 0 NOT NULL;