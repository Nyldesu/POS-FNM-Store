ALTER TABLE "shifts" DROP CONSTRAINT "shifts_device_id_devices_id_fk";
--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "key_cipher" text;--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE set null ON UPDATE no action;