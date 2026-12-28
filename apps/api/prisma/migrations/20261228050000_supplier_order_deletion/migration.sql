-- CreateTable
CREATE TABLE "SupplierOrderDeletion" (
    "userId" TEXT NOT NULL,
    "supplier" "Supplier" NOT NULL,
    "orderNumber" TEXT NOT NULL,
    "deletedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupplierOrderDeletion_pkey" PRIMARY KEY ("userId","supplier","orderNumber")
);

-- AddForeignKey
ALTER TABLE "SupplierOrderDeletion" ADD CONSTRAINT "SupplierOrderDeletion_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

