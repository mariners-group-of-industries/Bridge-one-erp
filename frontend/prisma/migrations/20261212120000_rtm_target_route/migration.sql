-- RTM Configuration › Target Setup › Route Wise: a target may name a route (Sales Setup node).
ALTER TABLE "rtm_targets" ADD COLUMN IF NOT EXISTS "routeNodeId" UUID;
CREATE INDEX IF NOT EXISTS "rtm_targets_routeNodeId_idx" ON "rtm_targets"("routeNodeId");
DO $$ BEGIN
  ALTER TABLE "rtm_targets" ADD CONSTRAINT "rtm_targets_routeNodeId_fkey" FOREIGN KEY ("routeNodeId") REFERENCES "sales_territory_nodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
