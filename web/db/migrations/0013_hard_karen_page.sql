ALTER TYPE "public"."return_status" ADD VALUE 'replaced';--> statement-breakpoint
ALTER TABLE "returns" ADD COLUMN "resolution" text DEFAULT 'refund' NOT NULL;--> statement-breakpoint
ALTER TABLE "returns" ADD COLUMN "replacement_courier" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "returns" ADD COLUMN "replacement_tracking" text DEFAULT '' NOT NULL;