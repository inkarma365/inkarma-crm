PRAGMA foreign_keys=OFF;--> statement-breakpoint
DROP TABLE `job_device`;--> statement-breakpoint
DROP TABLE `device`;--> statement-breakpoint
DROP TABLE `secret_reveal`;--> statement-breakpoint
CREATE TABLE `__new_job` (
	`id` text PRIMARY KEY,
	`code` text NOT NULL UNIQUE,
	`workspace` text NOT NULL,
	`customerId` text NOT NULL,
	`status` text NOT NULL,
	`urgency` text NOT NULL,
	`title` text NOT NULL,
	`category` text,
	`description` text NOT NULL,
	`deadline` text,
	`domainId` text,
	`linkedJobId` text,
	`publicToken` text NOT NULL UNIQUE,
	`signToken` text,
	`signTokenExpiresAt` integer,
	`signature` text,
	`quoteAmountCents` integer,
	`quoteDescription` text,
	`quoteVersion` integer DEFAULT 0 NOT NULL,
	`quoteSentAt` integer,
	`quoteResponse` text,
	`createdById` text NOT NULL,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	`statusChangedAt` integer NOT NULL,
	CONSTRAINT `fk_job_customerId_customer_id_fk` FOREIGN KEY (`customerId`) REFERENCES `customer`(`id`),
	CONSTRAINT `fk_job_domainId_domain_name_id_fk` FOREIGN KEY (`domainId`) REFERENCES `domain_name`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_job_linkedJobId_job_id_fk` FOREIGN KEY (`linkedJobId`) REFERENCES `job`(`id`)
);--> statement-breakpoint
-- Rows of a repair-shop database (never published) cannot be mapped to the new statuses or workspaces: the copy keeps what it can (the code becomes the title).
INSERT INTO `__new_job`(`id`, `code`, `workspace`, `customerId`, `status`, `urgency`, `title`, `category`, `description`, `linkedJobId`, `publicToken`, `signToken`, `signTokenExpiresAt`, `signature`, `quoteAmountCents`, `quoteDescription`, `quoteVersion`, `quoteSentAt`, `quoteResponse`, `createdById`, `createdAt`, `updatedAt`, `statusChangedAt`) SELECT `id`, `code`, `workspace`, `customerId`, `status`, `urgency`, `code`, `category`, `description`, `linkedJobId`, `publicToken`, `signToken`, `signTokenExpiresAt`, `signature`, `quoteAmountCents`, `quoteDescription`, `quoteVersion`, `quoteSentAt`, `quoteResponse`, `createdById`, `createdAt`, `updatedAt`, `statusChangedAt` FROM `job`;--> statement-breakpoint
DROP TABLE `job`;--> statement-breakpoint
ALTER TABLE `__new_job` RENAME TO `job`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `job_customerId_idx` ON `job` (`customerId`);--> statement-breakpoint
CREATE INDEX `job_status_idx` ON `job` (`status`);--> statement-breakpoint
CREATE INDEX `job_domainId_idx` ON `job` (`domainId`);--> statement-breakpoint
CREATE INDEX `job_signToken_idx` ON `job` (`signToken`);--> statement-breakpoint
CREATE INDEX `job_signature_linkHash_idx` ON `job` (json_extract("signature", '$.linkHash'));--> statement-breakpoint
ALTER TABLE `assignment_rule` DROP COLUMN `deviceType`;--> statement-breakpoint
ALTER TABLE `assignment_rule` DROP COLUMN `category`;--> statement-breakpoint
ALTER TABLE `assignment_rule` ADD `projectType` text;
