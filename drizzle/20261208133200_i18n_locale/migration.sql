ALTER TABLE `project_category` ADD `label_hr` text;--> statement-breakpoint
ALTER TABLE `project_service` ADD `label_hr` text;--> statement-breakpoint
ALTER TABLE `user` ADD `locale` text DEFAULT 'it' NOT NULL;--> statement-breakpoint
-- Croatian names of the seeded categories and services (custom rows keep NULL: they show `label`).
UPDATE `project_category` SET `label_hr` = 'Web stranice' WHERE `id` = 'siti_web';--> statement-breakpoint
UPDATE `project_category` SET `label_hr` = 'Marketing' WHERE `id` = 'marketing';--> statement-breakpoint
UPDATE `project_category` SET `label_hr` = 'AI' WHERE `id` = 'ai';--> statement-breakpoint
UPDATE `project_category` SET `label_hr` = 'Automatizacija' WHERE `id` = 'automazione';--> statement-breakpoint
UPDATE `project_service` SET `label_hr` = 'Web stranica za predstavljanje' WHERE `id` = 'sito_vetrina';--> statement-breakpoint
UPDATE `project_service` SET `label_hr` = 'Web trgovina' WHERE `id` = 'ecommerce';--> statement-breakpoint
UPDATE `project_service` SET `label_hr` = 'Odredišna stranica' WHERE `id` = 'landing';--> statement-breakpoint
UPDATE `project_service` SET `label_hr` = 'Redizajn web stranice' WHERE `id` = 'restyling';--> statement-breakpoint
UPDATE `project_service` SET `label_hr` = 'Web aplikacija / upravljački sustav' WHERE `id` = 'webapp';--> statement-breakpoint
UPDATE `project_service` SET `label_hr` = 'Održavanje i podrška' WHERE `id` = 'manutenzione';--> statement-breakpoint
UPDATE `project_service` SET `label_hr` = 'SEO' WHERE `id` = 'seo';--> statement-breakpoint
UPDATE `project_service` SET `label_hr` = 'Društvene mreže' WHERE `id` = 'social';--> statement-breakpoint
UPDATE `project_service` SET `label_hr` = 'Oglašivačke kampanje' WHERE `id` = 'adv';--> statement-breakpoint
UPDATE `project_service` SET `label_hr` = 'Logotip i vizualni identitet' WHERE `id` = 'branding';--> statement-breakpoint
UPDATE `project_service` SET `label_hr` = 'Grafika i tisak' WHERE `id` = 'grafica';--> statement-breakpoint
UPDATE `project_service` SET `label_hr` = 'Tekstovi i sadržaj' WHERE `id` = 'contenuti';
