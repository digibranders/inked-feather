ALTER TABLE "users" ADD COLUMN "contact_email" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "contact_phone" text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE INDEX "orders_phone" ON "orders" USING btree ("phone");