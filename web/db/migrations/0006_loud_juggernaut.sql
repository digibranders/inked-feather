CREATE SEQUENCE "public"."print_run_number" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 101 CACHE 1;--> statement-breakpoint
CREATE SEQUENCE "public"."submission_number" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 101 CACHE 1;--> statement-breakpoint
CREATE SEQUENCE "public"."trade_number" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 201 CACHE 1;--> statement-breakpoint
CREATE TABLE "credit_notes" (
	"number" text PRIMARY KEY NOT NULL,
	"invoice_number" text NOT NULL,
	"order_id" text NOT NULL,
	"return_id" uuid,
	"body" jsonb NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_notes_return_id_unique" UNIQUE("return_id")
);
--> statement-breakpoint
CREATE TABLE "document_counters" (
	"series" text PRIMARY KEY NOT NULL,
	"last" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "page_views" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"visitor" text NOT NULL,
	"visit" text NOT NULL,
	"path" text NOT NULL,
	"source" text NOT NULL,
	"country" text NOT NULL,
	"device" text NOT NULL,
	"browser" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "print_runs" (
	"id" text PRIMARY KEY DEFAULT 'P-' || nextval('print_run_number') NOT NULL,
	"edition_id" uuid NOT NULL,
	"qty" integer NOT NULL,
	"printer" text NOT NULL,
	"unit_cost_paise" integer NOT NULL,
	"due" date NOT NULL,
	"status" text DEFAULT 'ordered' NOT NULL,
	"split" jsonb,
	"received_at" timestamp with time zone,
	"staff_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "print_runs_amounts" CHECK ("print_runs"."qty" between 1 and 100000 and "print_runs"."unit_cost_paise" >= 0)
);
--> statement-breakpoint
CREATE TABLE "royalty_accounts" (
	"author_id" text PRIMARY KEY NOT NULL,
	"advance_paise" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "royalty_payouts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"author_id" text NOT NULL,
	"gross_paise" integer NOT NULL,
	"tds_paise" integer NOT NULL,
	"net_paise" integer NOT NULL,
	"reference" text NOT NULL,
	"staff_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "royalty_payouts_reference_unique" UNIQUE("reference"),
	CONSTRAINT "royalty_payouts_sum" CHECK ("royalty_payouts"."gross_paise" = "royalty_payouts"."tds_paise" + "royalty_payouts"."net_paise" and "royalty_payouts"."net_paise" >= 0 and "royalty_payouts"."gross_paise" > 0)
);
--> statement-breakpoint
CREATE TABLE "royalty_rates" (
	"author_id" text NOT NULL,
	"starts_on" date NOT NULL,
	"hardcover" integer NOT NULL,
	"paperback" integer NOT NULL,
	"ebook" integer NOT NULL,
	CONSTRAINT "royalty_rates_author_id_starts_on_pk" PRIMARY KEY("author_id","starts_on"),
	CONSTRAINT "royalty_rates_range" CHECK (least("royalty_rates"."hardcover", "royalty_rates"."paperback", "royalty_rates"."ebook") >= 0 and greatest("royalty_rates"."hardcover", "royalty_rates"."paperback", "royalty_rates"."ebook") <= 6000)
);
--> statement-breakpoint
CREATE TABLE "submissions" (
	"id" text PRIMARY KEY DEFAULT 'M-' || nextval('submission_number') NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"title" text NOT NULL,
	"genre" text NOT NULL,
	"words" integer NOT NULL,
	"synopsis" text NOT NULL,
	"file_key" text NOT NULL,
	"file_mime" text NOT NULL,
	"file_bytes" integer NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"staff_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trade_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"trade_id" text NOT NULL,
	"edition_id" uuid,
	"book_id" text NOT NULL,
	"title" text NOT NULL,
	"format" "book_format" NOT NULL,
	"qty" integer NOT NULL,
	"unit_paise" integer NOT NULL,
	"hsn" text NOT NULL,
	"sent_from" jsonb,
	CONSTRAINT "trade_lines_qty" CHECK ("trade_lines"."qty" between 1 and 100000)
);
--> statement-breakpoint
CREATE TABLE "trade_orders" (
	"id" text PRIMARY KEY DEFAULT 'T-' || nextval('trade_number') NOT NULL,
	"shop" text NOT NULL,
	"email" text NOT NULL,
	"address" text NOT NULL,
	"city" text NOT NULL,
	"state" text NOT NULL,
	"pincode" text NOT NULL,
	"gstin" text DEFAULT '' NOT NULL,
	"discount_percent" smallint NOT NULL,
	"status" text DEFAULT 'enquiry' NOT NULL,
	"dispatched_at" timestamp with time zone,
	"paid_at" timestamp with time zone,
	"reference" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trade_orders_discount" CHECK ("trade_orders"."discount_percent" between 0 and 55)
);
--> statement-breakpoint
ALTER TABLE "invoices" ALTER COLUMN "order_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "trade_id" text;--> statement-breakpoint
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_invoice_number_invoices_number_fk" FOREIGN KEY ("invoice_number") REFERENCES "public"."invoices"("number") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_return_id_returns_id_fk" FOREIGN KEY ("return_id") REFERENCES "public"."returns"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "print_runs" ADD CONSTRAINT "print_runs_edition_id_editions_id_fk" FOREIGN KEY ("edition_id") REFERENCES "public"."editions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "print_runs" ADD CONSTRAINT "print_runs_staff_id_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "royalty_accounts" ADD CONSTRAINT "royalty_accounts_author_id_authors_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."authors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "royalty_payouts" ADD CONSTRAINT "royalty_payouts_author_id_authors_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."authors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "royalty_payouts" ADD CONSTRAINT "royalty_payouts_staff_id_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "royalty_rates" ADD CONSTRAINT "royalty_rates_author_id_authors_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."authors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_staff_id_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_lines" ADD CONSTRAINT "trade_lines_trade_id_trade_orders_id_fk" FOREIGN KEY ("trade_id") REFERENCES "public"."trade_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_lines" ADD CONSTRAINT "trade_lines_edition_id_editions_id_fk" FOREIGN KEY ("edition_id") REFERENCES "public"."editions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "credit_notes_when" ON "credit_notes" USING btree ("issued_at");--> statement-breakpoint
CREATE INDEX "credit_notes_order" ON "credit_notes" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "credit_notes_whole_order" ON "credit_notes" USING btree ("order_id") WHERE "credit_notes"."return_id" is null;--> statement-breakpoint
CREATE INDEX "page_views_when" ON "page_views" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "print_runs_status" ON "print_runs" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "royalty_payouts_author" ON "royalty_payouts" USING btree ("author_id");--> statement-breakpoint
CREATE INDEX "submissions_status" ON "submissions" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "trade_lines_order" ON "trade_lines" USING btree ("trade_id");--> statement-breakpoint
CREATE INDEX "trade_orders_status" ON "trade_orders" USING btree ("status","created_at");--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_trade_id_trade_orders_id_fk" FOREIGN KEY ("trade_id") REFERENCES "public"."trade_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invoices_when" ON "invoices" USING btree ("issued_at");--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_trade_id_unique" UNIQUE("trade_id");--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_one_sale" CHECK (num_nonnulls("invoices"."order_id", "invoices"."trade_id") = 1);