ALTER TYPE "public"."payment_method" ADD VALUE 'GCASH';--> statement-breakpoint
ALTER TYPE "public"."payment_method" ADD VALUE 'MAYA';--> statement-breakpoint
ALTER TYPE "public"."payment_method" ADD VALUE 'QRPH';--> statement-breakpoint
ALTER TABLE "store_settings" ALTER COLUMN "gst_rate_bps" SET DEFAULT 0;--> statement-breakpoint
-- Clear the old Singapore 9% default (only if it was never changed)
UPDATE "store_settings" SET "gst_rate_bps" = 0 WHERE "gst_rate_bps" = 900;