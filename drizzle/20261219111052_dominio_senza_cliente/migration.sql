PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_domain_name` (
	`id` text PRIMARY KEY,
	`customerId` text,
	`name` text NOT NULL UNIQUE,
	`managedByUs` integer DEFAULT true NOT NULL,
	`renewalPriceCents` integer,
	`reminderEnabled` integer DEFAULT true NOT NULL,
	`agentEditedAt` integer,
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
INSERT INTO `__new_domain_name`(`id`, `customerId`, `name`, `managedByUs`, `renewalPriceCents`, `reminderEnabled`, `agentEditedAt`, `notes`, `registrar`, `registeredAt`, `expiresAt`, `expiresAtManual`, `nameservers`, `dnsProvider`, `dns`, `whoisStatus`, `whoisSource`, `whoisCheckedAt`, `whoisError`, `monitorEnabled`, `monitorUrl`, `siteStatus`, `siteHttpStatus`, `siteError`, `siteResponseMs`, `siteCheckedAt`, `siteStatusSince`, `siteFailures`, `siteAlerted`, `sslExpiresAt`, `sslIssuer`, `createdById`, `createdAt`, `updatedAt`) SELECT `id`, `customerId`, `name`, `managedByUs`, `renewalPriceCents`, `reminderEnabled`, `agentEditedAt`, `notes`, `registrar`, `registeredAt`, `expiresAt`, `expiresAtManual`, `nameservers`, `dnsProvider`, `dns`, `whoisStatus`, `whoisSource`, `whoisCheckedAt`, `whoisError`, `monitorEnabled`, `monitorUrl`, `siteStatus`, `siteHttpStatus`, `siteError`, `siteResponseMs`, `siteCheckedAt`, `siteStatusSince`, `siteFailures`, `siteAlerted`, `sslExpiresAt`, `sslIssuer`, `createdById`, `createdAt`, `updatedAt` FROM `domain_name`;--> statement-breakpoint
DROP TABLE `domain_name`;--> statement-breakpoint
ALTER TABLE `__new_domain_name` RENAME TO `domain_name`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `domain_name_customerId_idx` ON `domain_name` (`customerId`);--> statement-breakpoint
CREATE INDEX `domain_name_expiresAt_idx` ON `domain_name` (`expiresAt`);