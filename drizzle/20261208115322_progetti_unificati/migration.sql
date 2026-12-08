CREATE TABLE `job_category` (
	`jobId` text NOT NULL,
	`categoryId` text NOT NULL,
	CONSTRAINT `job_category_pk` PRIMARY KEY(`jobId`, `categoryId`),
	CONSTRAINT `fk_job_category_jobId_job_id_fk` FOREIGN KEY (`jobId`) REFERENCES `job`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_job_category_categoryId_project_category_id_fk` FOREIGN KEY (`categoryId`) REFERENCES `project_category`(`id`)
);
--> statement-breakpoint
CREATE TABLE `job_service` (
	`jobId` text NOT NULL,
	`serviceId` text NOT NULL,
	CONSTRAINT `job_service_pk` PRIMARY KEY(`jobId`, `serviceId`),
	CONSTRAINT `fk_job_service_jobId_job_id_fk` FOREIGN KEY (`jobId`) REFERENCES `job`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_job_service_serviceId_project_service_id_fk` FOREIGN KEY (`serviceId`) REFERENCES `project_service`(`id`)
);
--> statement-breakpoint
CREATE TABLE `project_category` (
	`id` text PRIMARY KEY,
	`label` text NOT NULL,
	`color` text NOT NULL,
	`position` integer NOT NULL,
	`archivedAt` integer,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `project_service` (
	`id` text PRIMARY KEY,
	`categoryId` text NOT NULL,
	`label` text NOT NULL,
	`position` integer NOT NULL,
	`archivedAt` integer,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_project_service_categoryId_project_category_id_fk` FOREIGN KEY (`categoryId`) REFERENCES `project_category`(`id`)
);
--> statement-breakpoint
ALTER TABLE `assignment_rule` ADD `categoryId` text REFERENCES project_category(id);--> statement-breakpoint
ALTER TABLE `assignment_rule` ADD `serviceId` text REFERENCES project_service(id);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_job` (
	`id` text PRIMARY KEY,
	`code` text NOT NULL UNIQUE,
	`workspace` text,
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
);
--> statement-breakpoint
-- rowid is copied too: runMigrations tells old foreign key violations from new ones by table + rowid + parent.
INSERT INTO `__new_job`(rowid, `id`, `code`, `workspace`, `customerId`, `status`, `urgency`, `title`, `category`, `description`, `deadline`, `domainId`, `linkedJobId`, `publicToken`, `signToken`, `signTokenExpiresAt`, `signature`, `quoteAmountCents`, `quoteDescription`, `quoteVersion`, `quoteSentAt`, `quoteResponse`, `createdById`, `createdAt`, `updatedAt`, `statusChangedAt`) SELECT rowid, `id`, `code`, `workspace`, `customerId`, `status`, `urgency`, `title`, `category`, `description`, `deadline`, `domainId`, `linkedJobId`, `publicToken`, `signToken`, `signTokenExpiresAt`, `signature`, `quoteAmountCents`, `quoteDescription`, `quoteVersion`, `quoteSentAt`, `quoteResponse`, `createdById`, `createdAt`, `updatedAt`, `statusChangedAt` FROM `job`;--> statement-breakpoint
DROP TABLE `job`;--> statement-breakpoint
ALTER TABLE `__new_job` RENAME TO `job`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `job_customerId_idx` ON `job` (`customerId`);--> statement-breakpoint
CREATE INDEX `job_status_idx` ON `job` (`status`);--> statement-breakpoint
CREATE INDEX `job_domainId_idx` ON `job` (`domainId`);--> statement-breakpoint
CREATE INDEX `job_signToken_idx` ON `job` (`signToken`);--> statement-breakpoint
CREATE INDEX `job_signature_linkHash_idx` ON `job` (json_extract("signature", '$.linkHash'));--> statement-breakpoint
CREATE INDEX `job_category_categoryId_idx` ON `job_category` (`categoryId`);--> statement-breakpoint
CREATE INDEX `job_service_serviceId_idx` ON `job_service` (`serviceId`);--> statement-breakpoint
CREATE INDEX `project_service_categoryId_idx` ON `project_service` (`categoryId`);--> statement-breakpoint
-- Seed: the four macro categories and the old project types as services (same ids and labels; `altro` is dropped).
INSERT INTO `project_category`(`id`, `label`, `color`, `position`, `archivedAt`, `createdAt`) VALUES
	('siti_web', 'Siti web', 'blu', 0, NULL, CAST(strftime('%s','now') AS INTEGER) * 1000),
	('marketing', 'Marketing', 'viola', 1, NULL, CAST(strftime('%s','now') AS INTEGER) * 1000),
	('ai', 'AI', 'verde', 2, NULL, CAST(strftime('%s','now') AS INTEGER) * 1000),
	('automazione', 'Automazione', 'arancio', 3, NULL, CAST(strftime('%s','now') AS INTEGER) * 1000);--> statement-breakpoint
INSERT INTO `project_service`(`id`, `categoryId`, `label`, `position`, `archivedAt`, `createdAt`) VALUES
	('sito_vetrina', 'siti_web', 'Sito vetrina', 0, NULL, CAST(strftime('%s','now') AS INTEGER) * 1000),
	('ecommerce', 'siti_web', 'E-commerce', 1, NULL, CAST(strftime('%s','now') AS INTEGER) * 1000),
	('landing', 'siti_web', 'Landing page', 2, NULL, CAST(strftime('%s','now') AS INTEGER) * 1000),
	('restyling', 'siti_web', 'Restyling sito', 3, NULL, CAST(strftime('%s','now') AS INTEGER) * 1000),
	('webapp', 'siti_web', 'Web app / gestionale', 4, NULL, CAST(strftime('%s','now') AS INTEGER) * 1000),
	('manutenzione', 'siti_web', 'Manutenzione e assistenza', 5, NULL, CAST(strftime('%s','now') AS INTEGER) * 1000),
	('seo', 'marketing', 'SEO', 0, NULL, CAST(strftime('%s','now') AS INTEGER) * 1000),
	('social', 'marketing', 'Social media', 1, NULL, CAST(strftime('%s','now') AS INTEGER) * 1000),
	('adv', 'marketing', 'Campagne ADV', 2, NULL, CAST(strftime('%s','now') AS INTEGER) * 1000),
	('branding', 'marketing', 'Logo e brand identity', 3, NULL, CAST(strftime('%s','now') AS INTEGER) * 1000),
	('grafica', 'marketing', 'Grafica e stampa', 4, NULL, CAST(strftime('%s','now') AS INTEGER) * 1000),
	('contenuti', 'marketing', 'Testi e contenuti', 5, NULL, CAST(strftime('%s','now') AS INTEGER) * 1000);--> statement-breakpoint
-- Backfill of the links. Work line -> category (web -> siti_web, mkt -> marketing; null/unknown workspace gets none here).
INSERT OR IGNORE INTO `job_category`(`jobId`, `categoryId`) SELECT `id`, CASE `workspace` WHEN 'web' THEN 'siti_web' WHEN 'mkt' THEN 'marketing' END FROM `job` WHERE `workspace` IN ('web', 'mkt');--> statement-breakpoint
-- Old project type -> service, whatever the line (`altro`, none and unknown types stay without a service)...
INSERT OR IGNORE INTO `job_service`(`jobId`, `serviceId`) SELECT j.`id`, s.`id` FROM `job` j JOIN `project_service` s ON s.`id` = j.`category`;--> statement-breakpoint
-- ...and the service's owning category is always one of the project's categories (web + seo = Siti web AND Marketing).
INSERT OR IGNORE INTO `job_category`(`jobId`, `categoryId`) SELECT js.`jobId`, s.`categoryId` FROM `job_service` js JOIN `project_service` s ON s.`id` = js.`serviceId`;--> statement-breakpoint
-- A project must have at least one category: the ones still without (null/unknown workspace, no service) go by the code prefix
-- (MKT -> marketing, anything else, WEB included -> siti_web).
INSERT OR IGNORE INTO `job_category`(`jobId`, `categoryId`) SELECT `id`, CASE WHEN `code` LIKE 'MKT%' THEN 'marketing' ELSE 'siti_web' END FROM `job` WHERE `id` NOT IN (SELECT `jobId` FROM `job_category`);--> statement-breakpoint
-- Assignment rules: workspace -> category, projectType -> service. A projectType that is a known service wins (its own category,
-- also when it belongs to the other line); `altro`/none -> any service of the category. Anomalies (unknown workspace, unknown
-- projectType) keep the rule but DISABLE it for admin review, never silently broadening an enabled one.
UPDATE `assignment_rule` SET
	`categoryId` = COALESCE((SELECT s.`categoryId` FROM `project_service` s WHERE s.`id` = `assignment_rule`.`projectType`), CASE `workspace` WHEN 'web' THEN 'siti_web' WHEN 'mkt' THEN 'marketing' END),
	`serviceId` = (SELECT s.`id` FROM `project_service` s WHERE s.`id` = `assignment_rule`.`projectType`),
	`enabled` = CASE WHEN `workspace` IN ('web', 'mkt') AND (`projectType` IS NULL OR `projectType` = 'altro' OR `projectType` IN (SELECT `id` FROM `project_service`)) THEN `enabled` ELSE 0 END;--> statement-breakpoint
ALTER TABLE `assignment_rule` DROP COLUMN `workspace`;--> statement-breakpoint
ALTER TABLE `assignment_rule` DROP COLUMN `projectType`;