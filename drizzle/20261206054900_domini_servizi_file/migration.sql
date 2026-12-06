CREATE TABLE `customer_document` (
	`id` text PRIMARY KEY,
	`customerId` text NOT NULL,
	`category` text NOT NULL,
	`title` text NOT NULL,
	`docDate` text,
	`amountCents` integer,
	`quoteStatus` text,
	`notes` text,
	`path` text NOT NULL,
	`originalName` text NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL,
	`createdById` text NOT NULL,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_customer_document_customerId_customer_id_fk` FOREIGN KEY (`customerId`) REFERENCES `customer`(`id`)
);
--> statement-breakpoint
CREATE TABLE `domain_check` (
	`id` text PRIMARY KEY,
	`domainId` text NOT NULL,
	`at` integer NOT NULL,
	`status` text NOT NULL,
	`httpStatus` integer,
	`responseMs` integer,
	`error` text,
	CONSTRAINT `fk_domain_check_domainId_domain_name_id_fk` FOREIGN KEY (`domainId`) REFERENCES `domain_name`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `domain_name` (
	`id` text PRIMARY KEY,
	`customerId` text NOT NULL,
	`name` text NOT NULL UNIQUE,
	`managedByUs` integer DEFAULT true NOT NULL,
	`renewalPriceCents` integer,
	`reminderEnabled` integer DEFAULT true NOT NULL,
	`notes` text,
	`registrar` text,
	`registeredAt` integer,
	`expiresAt` integer,
	`expiresAtManual` text,
	`nameservers` text,
	`dnsProvider` text,
	`dns` text,
	`whoisStatus` text,
	`whoisSource` text,
	`whoisCheckedAt` integer,
	`whoisError` text,
	`monitorEnabled` integer DEFAULT true NOT NULL,
	`monitorUrl` text,
	`siteStatus` text,
	`siteHttpStatus` integer,
	`siteError` text,
	`siteResponseMs` integer,
	`siteCheckedAt` integer,
	`siteStatusSince` integer,
	`siteFailures` integer DEFAULT 0 NOT NULL,
	`siteAlerted` integer DEFAULT false NOT NULL,
	`sslExpiresAt` integer,
	`sslIssuer` text,
	`createdById` text NOT NULL,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	CONSTRAINT `fk_domain_name_customerId_customer_id_fk` FOREIGN KEY (`customerId`) REFERENCES `customer`(`id`)
);
--> statement-breakpoint
CREATE TABLE `file_share` (
	`id` text PRIMARY KEY,
	`kind` text NOT NULL,
	`storage` text NOT NULL,
	`title` text NOT NULL,
	`message` text,
	`paths` text NOT NULL,
	`tokenHash` text NOT NULL UNIQUE,
	`tokenEnc` text NOT NULL,
	`passwordHash` text,
	`expiresAt` integer,
	`deleteFilesOnExpiry` integer DEFAULT false NOT NULL,
	`notifyOnDownload` integer DEFAULT true NOT NULL,
	`customerId` text,
	`downloadCount` integer DEFAULT 0 NOT NULL,
	`lastDownloadAt` integer,
	`lastNotifiedAt` integer,
	`revokedAt` integer,
	`expiredAt` integer,
	`filesDeletedAt` integer,
	`createdById` text NOT NULL,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_file_share_customerId_customer_id_fk` FOREIGN KEY (`customerId`) REFERENCES `customer`(`id`)
);
--> statement-breakpoint
CREATE TABLE `file_share_download` (
	`id` text PRIMARY KEY,
	`shareId` text NOT NULL,
	`recipientId` text,
	`path` text,
	`at` integer NOT NULL,
	`ip` text,
	`userAgent` text,
	CONSTRAINT `fk_file_share_download_shareId_file_share_id_fk` FOREIGN KEY (`shareId`) REFERENCES `file_share`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_file_share_download_recipientId_file_share_recipient_id_fk` FOREIGN KEY (`recipientId`) REFERENCES `file_share_recipient`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `file_share_recipient` (
	`id` text PRIMARY KEY,
	`shareId` text NOT NULL,
	`email` text NOT NULL,
	`tokenHash` text NOT NULL UNIQUE,
	`tokenEnc` text NOT NULL,
	`emailStatus` text NOT NULL,
	`emailError` text,
	`sentAt` integer,
	`firstDownloadAt` integer,
	`downloadCount` integer DEFAULT 0 NOT NULL,
	CONSTRAINT `fk_file_share_recipient_shareId_file_share_id_fk` FOREIGN KEY (`shareId`) REFERENCES `file_share`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `renewal_log` (
	`id` text PRIMARY KEY,
	`itemKind` text NOT NULL,
	`itemId` text NOT NULL,
	`customerId` text NOT NULL,
	`fromDate` text,
	`toDate` text NOT NULL,
	`amountCents` integer,
	`byUserId` text,
	`at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `renewal_reminder` (
	`id` text PRIMARY KEY,
	`customerId` text NOT NULL,
	`dueDate` text NOT NULL,
	`leadDays` integer NOT NULL,
	`items` text NOT NULL,
	`itemsKey` text NOT NULL,
	`to` text,
	`status` text NOT NULL,
	`error` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`createdAt` integer NOT NULL,
	`sentAt` integer,
	CONSTRAINT `fk_renewal_reminder_customerId_customer_id_fk` FOREIGN KEY (`customerId`) REFERENCES `customer`(`id`)
);
--> statement-breakpoint
CREATE TABLE `service` (
	`id` text PRIMARY KEY,
	`customerId` text NOT NULL,
	`domainId` text,
	`kind` text NOT NULL,
	`description` text NOT NULL,
	`provider` text,
	`priceCents` integer NOT NULL,
	`costCents` integer,
	`period` text NOT NULL,
	`startedAt` text,
	`nextRenewalAt` text NOT NULL,
	`autoRenew` integer DEFAULT true NOT NULL,
	`reminderEnabled` integer DEFAULT true NOT NULL,
	`cancelledAt` integer,
	`notes` text,
	`createdById` text NOT NULL,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	CONSTRAINT `fk_service_customerId_customer_id_fk` FOREIGN KEY (`customerId`) REFERENCES `customer`(`id`),
	CONSTRAINT `fk_service_domainId_domain_name_id_fk` FOREIGN KEY (`domainId`) REFERENCES `domain_name`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX `customer_document_customerId_idx` ON `customer_document` (`customerId`);--> statement-breakpoint
CREATE INDEX `domain_check_domain_at_idx` ON `domain_check` (`domainId`,`at`);--> statement-breakpoint
CREATE INDEX `domain_check_at_idx` ON `domain_check` (`at`);--> statement-breakpoint
CREATE INDEX `domain_name_customerId_idx` ON `domain_name` (`customerId`);--> statement-breakpoint
CREATE INDEX `domain_name_expiresAt_idx` ON `domain_name` (`expiresAt`);--> statement-breakpoint
CREATE INDEX `file_share_expiresAt_idx` ON `file_share` (`expiresAt`);--> statement-breakpoint
CREATE INDEX `file_share_customerId_idx` ON `file_share` (`customerId`);--> statement-breakpoint
CREATE INDEX `file_share_download_shareId_idx` ON `file_share_download` (`shareId`,`at`);--> statement-breakpoint
CREATE INDEX `file_share_recipient_shareId_idx` ON `file_share_recipient` (`shareId`);--> statement-breakpoint
CREATE INDEX `renewal_log_item_idx` ON `renewal_log` (`itemKind`,`itemId`);--> statement-breakpoint
CREATE UNIQUE INDEX `renewal_reminder_claim_uq` ON `renewal_reminder` (`customerId`,`dueDate`,`leadDays`,`itemsKey`);--> statement-breakpoint
CREATE INDEX `renewal_reminder_customer_idx` ON `renewal_reminder` (`customerId`);--> statement-breakpoint
CREATE INDEX `service_customerId_idx` ON `service` (`customerId`);--> statement-breakpoint
CREATE INDEX `service_nextRenewalAt_idx` ON `service` (`nextRenewalAt`);