ALTER TABLE `managed_cts` ADD `min_free_gib` integer;--> statement-breakpoint
ALTER TABLE `managed_cts` ADD `restore_method` text;--> statement-breakpoint
ALTER TABLE `managed_cts` ADD `quiesce` integer DEFAULT false NOT NULL;