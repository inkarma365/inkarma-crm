CREATE TABLE `api_action` (
	`id` text PRIMARY KEY,
	`apiKeyId` text NOT NULL,
	`userId` text NOT NULL,
	`kind` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`targetType` text NOT NULL,
	`targetId` text NOT NULL,
	`payload` text NOT NULL,
	`recipients` text NOT NULL,
	`result` text,
	`error` text,
	`createdAt` integer NOT NULL,
	`decidedById` text,
	`decidedAt` integer,
	`contactChangedWarning` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE `api_audit` (
	`id` text PRIMARY KEY,
	`apiKeyId` text NOT NULL,
	`userId` text NOT NULL,
	`requestId` text NOT NULL,
	`method` text NOT NULL,
	`operationId` text,
	`resourceType` text,
	`resourceId` text,
	`status` integer NOT NULL,
	`errorCode` text,
	`ip` text,
	`userAgent` text,
	`durationMs` integer NOT NULL,
	`at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `api_audit_agg` (
	`bucketMinute` integer NOT NULL,
	`kind` text NOT NULL,
	`subject` text NOT NULL,
	`count` integer DEFAULT 0 NOT NULL,
	CONSTRAINT `api_audit_agg_pk` PRIMARY KEY(`bucketMinute`, `kind`, `subject`)
);
--> statement-breakpoint
CREATE TABLE `api_idempotency` (
	`apiKeyId` text NOT NULL,
	`key` text NOT NULL,
	`method` text NOT NULL,
	`route` text NOT NULL,
	`requestHash` text NOT NULL,
	`state` text DEFAULT 'pending' NOT NULL,
	`status` integer,
	`responseJson` text,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `api_key` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`keyId` text NOT NULL UNIQUE,
	`secretHash` text NOT NULL,
	`pepperVersion` integer DEFAULT 1 NOT NULL,
	`userId` text NOT NULL,
	`scopes` text NOT NULL,
	`allowedCidrs` text,
	`quotas` text NOT NULL,
	`createdById` text NOT NULL,
	`createdAt` integer NOT NULL,
	`expiresAt` integer NOT NULL,
	`lastUsedAt` integer,
	`lastUsedIp` text,
	`revokedAt` integer,
	`revokedById` text,
	`expiryWarnedAt` integer
);
--> statement-breakpoint
CREATE TABLE `api_quota` (
	`apiKeyId` text NOT NULL,
	`day` text NOT NULL,
	`bucket` text NOT NULL,
	`count` integer DEFAULT 0 NOT NULL,
	CONSTRAINT `api_quota_pk` PRIMARY KEY(`apiKeyId`, `day`, `bucket`)
);
--> statement-breakpoint
ALTER TABLE `customer` ADD `contactChangedByServiceAt` integer;--> statement-breakpoint
ALTER TABLE `user` ADD `is_service` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `api_action_status_createdAt_idx` ON `api_action` (`status`,`createdAt`);--> statement-breakpoint
CREATE INDEX `api_action_apiKeyId_idx` ON `api_action` (`apiKeyId`);--> statement-breakpoint
CREATE INDEX `api_audit_apiKeyId_at_idx` ON `api_audit` (`apiKeyId`,`at`);--> statement-breakpoint
CREATE INDEX `api_audit_at_idx` ON `api_audit` (`at`);--> statement-breakpoint
CREATE UNIQUE INDEX `api_idempotency_key_uq` ON `api_idempotency` (`apiKeyId`,`key`);--> statement-breakpoint
CREATE INDEX `api_idempotency_createdAt_idx` ON `api_idempotency` (`createdAt`);--> statement-breakpoint
CREATE INDEX `api_key_userId_idx` ON `api_key` (`userId`);