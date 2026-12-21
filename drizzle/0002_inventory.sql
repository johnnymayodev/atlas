CREATE TABLE `image_checks` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`ct_id` integer NOT NULL,
	`container` text NOT NULL,
	`image` text NOT NULL,
	`image_id` text NOT NULL,
	`container_state` text NOT NULL,
	`health` text,
	`status` text NOT NULL,
	`remote_digest` text,
	`reason` text,
	`checked_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `image_checks_ct_id` ON `image_checks` (`ct_id`);--> statement-breakpoint
CREATE TABLE `managed_cts` (
	`ct_id` integer PRIMARY KEY NOT NULL,
	`recipe` text NOT NULL,
	`state` text NOT NULL,
	`free_bytes` integer,
	`restore_kind` text,
	`restore_name` text,
	`restore_created` integer,
	`job_kind` text,
	`job_status` text,
	`job_started` integer,
	`job_finished` integer,
	`job_message` text,
	`job_resolution` text,
	`job_logged_started` integer,
	`seen_at` integer NOT NULL
);
