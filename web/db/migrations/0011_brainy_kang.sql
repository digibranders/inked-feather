CREATE TABLE "courier_bookings" (
	"order_id" text NOT NULL,
	"warehouse_id" text NOT NULL,
	"sr_order_id" integer NOT NULL,
	"shipment_id" integer NOT NULL,
	"awb" text DEFAULT '' NOT NULL,
	"courier" text DEFAULT '' NOT NULL,
	"label_url" text DEFAULT '' NOT NULL,
	"state" text DEFAULT 'booked' NOT NULL,
	"cancelled_at" timestamp with time zone,
	"checked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "courier_bookings_order_id_warehouse_id_pk" PRIMARY KEY("order_id","warehouse_id")
);
--> statement-breakpoint
ALTER TABLE "courier_bookings" ADD CONSTRAINT "courier_bookings_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "courier_bookings" ADD CONSTRAINT "courier_bookings_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "courier_bookings_awb" ON "courier_bookings" USING btree ("awb");