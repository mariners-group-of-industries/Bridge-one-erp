-- RTM › Configuration › Branch Config › Territory Config: the role of each Sales Setup layer.
CREATE TABLE IF NOT EXISTS "rtm_layer_roles" (
    "layerId" UUID NOT NULL,
    "isLast" BOOLEAN NOT NULL DEFAULT false,
    "isSecondLast" BOOLEAN NOT NULL DEFAULT false,
    "isSrLevel" BOOLEAN NOT NULL DEFAULT false,
    "isManpower" BOOLEAN NOT NULL DEFAULT false,
    "updatedBy" VARCHAR(150) NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "rtm_layer_roles_pkey" PRIMARY KEY ("layerId")
);

DO $$ BEGIN
  ALTER TABLE "rtm_layer_roles" ADD CONSTRAINT "rtm_layer_roles_layerId_fkey" FOREIGN KEY ("layerId") REFERENCES "sales_territory_layers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
