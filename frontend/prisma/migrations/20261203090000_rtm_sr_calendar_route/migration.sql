-- SR Calendar Setup: the Route an SR covers on each day.
ALTER TABLE "rtm_sr_calendar_days" ADD COLUMN "routeNodeId" UUID;

CREATE INDEX "rtm_sr_calendar_days_routeNodeId_idx" ON "rtm_sr_calendar_days"("routeNodeId");

ALTER TABLE "rtm_sr_calendar_days" ADD CONSTRAINT "rtm_sr_calendar_days_routeNodeId_fkey" FOREIGN KEY ("routeNodeId") REFERENCES "sales_territory_nodes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
