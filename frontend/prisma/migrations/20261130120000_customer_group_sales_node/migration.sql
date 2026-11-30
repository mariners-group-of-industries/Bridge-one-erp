-- Partner Group / Sub Group mirror Sales Setup: a Division node (Partner Group) or a Base node (Sub Group).
ALTER TABLE "customer_groups" ADD COLUMN "salesTerritoryNodeId" UUID;

CREATE UNIQUE INDEX "customer_groups_salesTerritoryNodeId_key" ON "customer_groups"("salesTerritoryNodeId");

ALTER TABLE "customer_groups" ADD CONSTRAINT "customer_groups_salesTerritoryNodeId_fkey"
  FOREIGN KEY ("salesTerritoryNodeId") REFERENCES "sales_territory_nodes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
