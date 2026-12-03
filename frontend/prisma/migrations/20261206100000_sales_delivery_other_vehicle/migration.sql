-- Delivery From SO › Vehicle › "Others": a vehicle that is not in the vehicle list,
-- its details typed on the delivery itself.
ALTER TABLE "sales_deliveries" ADD COLUMN "vehicleSize" VARCHAR(50),
ADD COLUMN "vehicleName" VARCHAR(100),
ADD COLUMN "chassisNumber" VARCHAR(60),
ADD COLUMN "serviceProvider" VARCHAR(150),
ADD COLUMN "vehicleContact" VARCHAR(30);
