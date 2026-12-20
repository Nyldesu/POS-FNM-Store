ALTER TABLE "loyalty_settings" ALTER COLUMN "points_per_dollar_off" SET DEFAULT 10;--> statement-breakpoint
ALTER TABLE "loyalty_settings" ALTER COLUMN "min_redeem_points" SET DEFAULT 50;--> statement-breakpoint
ALTER TABLE "loyalty_settings" ADD COLUMN "spend_per_point_cents" integer DEFAULT 1000 NOT NULL;--> statement-breakpoint
-- Stores still on the original rule (1 point per peso, 100 points = 1 peso off) move to the new
-- scale: 1 point per 10 pesos, 10 points = 1 peso off. Existing balances are converted at
-- 10 old points = 1 new point so every member keeps the same peso value (rounded).
INSERT INTO "points_ledger" ("member_id", "type", "points", "reason")
SELECT "member_id", 'ADJUST', ROUND(SUM("points") / 10.0)::int - SUM("points")::int,
       'Points converted to the new scale (10 old points = 1 new point)'
FROM "points_ledger"
WHERE EXISTS (SELECT 1 FROM "loyalty_settings" WHERE "id" = 1 AND "points_per_dollar" = 1 AND "points_per_dollar_off" = 100)
GROUP BY "member_id"
HAVING SUM("points") > 0 AND ROUND(SUM("points") / 10.0)::int <> SUM("points")::int;
--> statement-breakpoint
UPDATE "loyalty_settings" SET "points_per_dollar_off" = 10, "min_redeem_points" = 50
WHERE "id" = 1 AND "points_per_dollar" = 1 AND "points_per_dollar_off" = 100;
--> statement-breakpoint
-- A store that had changed the old earn rate keeps the same rate under the new setting.
UPDATE "loyalty_settings" SET "spend_per_point_cents" = GREATEST(1, ROUND(100.0 / "points_per_dollar"))::int
WHERE "id" = 1 AND "points_per_dollar" > 0 AND NOT ("points_per_dollar" = 1 AND "points_per_dollar_off" IN (10, 100));
