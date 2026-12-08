CREATE TABLE `quote_link` (
	`id` text PRIMARY KEY,
	`jobId` text NOT NULL,
	`version` integer NOT NULL,
	`token` text NOT NULL UNIQUE,
	`amountCents` integer NOT NULL,
	`description` text NOT NULL,
	`sentAt` integer NOT NULL,
	`sentById` text,
	`pdfAttached` integer DEFAULT false NOT NULL,
	`firstOpenedAt` integer,
	`lastOpenedAt` integer,
	`openCount` integer DEFAULT 0 NOT NULL,
	`pdfDownloadCount` integer DEFAULT 0 NOT NULL,
	CONSTRAINT `fk_quote_link_jobId_job_id_fk` FOREIGN KEY (`jobId`) REFERENCES `job`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `quote_view` (
	`id` text PRIMARY KEY,
	`quoteLinkId` text NOT NULL,
	`at` integer NOT NULL,
	`kind` text NOT NULL,
	`source` text NOT NULL,
	`bot` integer DEFAULT false NOT NULL,
	`ip` text,
	`userAgent` text,
	CONSTRAINT `fk_quote_view_quoteLinkId_quote_link_id_fk` FOREIGN KEY (`quoteLinkId`) REFERENCES `quote_link`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX `quote_link_job_version` ON `quote_link` (`jobId`,`version`);--> statement-breakpoint
CREATE INDEX `quote_view_link_at` ON `quote_view` (`quoteLinkId`,`at`);--> statement-breakpoint
-- Backfill: quotes already sent get a link for their current version (no earlier version survives).
INSERT INTO `quote_link` (`id`, `jobId`, `version`, `token`, `amountCents`, `description`, `sentAt`, `pdfAttached`, `openCount`, `pdfDownloadCount`)
SELECT lower(hex(randomblob(16))), `id`, `quoteVersion`, lower(hex(randomblob(13))), `quoteAmountCents`, coalesce(`quoteDescription`, ''), coalesce(`quoteSentAt`, `updatedAt`), 0, 0, 0
FROM `job`
WHERE `quoteVersion` > 0 AND `quoteAmountCents` IS NOT NULL;
