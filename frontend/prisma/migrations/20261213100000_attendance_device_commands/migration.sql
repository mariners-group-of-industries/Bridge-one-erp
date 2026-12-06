-- CreateTable
CREATE TABLE "attendance_device_commands" (
    "id" UUID NOT NULL,
    "seq" SERIAL NOT NULL,
    "deviceId" UUID NOT NULL,
    "employeeId" UUID,
    "command" VARCHAR(500) NOT NULL,
    "status" VARCHAR(10) NOT NULL DEFAULT 'PENDING',
    "returnCode" INTEGER,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "sentAt" TIMESTAMPTZ(3),
    "doneAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_device_commands_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "attendance_device_commands_seq_key" ON "attendance_device_commands"("seq");

-- CreateIndex
CREATE INDEX "attendance_device_commands_deviceId_status_idx" ON "attendance_device_commands"("deviceId", "status");

-- CreateIndex
CREATE INDEX "attendance_device_commands_employeeId_idx" ON "attendance_device_commands"("employeeId");

-- AddForeignKey
ALTER TABLE "attendance_device_commands" ADD CONSTRAINT "attendance_device_commands_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "attendance_devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_device_commands" ADD CONSTRAINT "attendance_device_commands_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
