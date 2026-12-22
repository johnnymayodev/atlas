CREATE TABLE `events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`ct_id` integer NOT NULL,
	`kind` text NOT NULL,
	`message` text NOT NULL,
	`at` integer NOT NULL
);
