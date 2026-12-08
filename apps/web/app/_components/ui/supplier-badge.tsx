import { Badge } from '@chakra-ui/react';
import type { Supplier } from '@vinyl-order/shared';

import { SUPPLIER_LABEL } from '@/lib/utils/supplier-order';

/**
 * A shop, as a quiet white pill: beside a supplier order's number, the shop
 * where it lives; beside a listing, an offer or a cart line, where it sells.
 *
 * @param supplier - the shop
 */
export default function SupplierBadge({ supplier }: { supplier: Supplier }) {
  return (
    <Badge
      bg="white"
      color="gray.800"
      borderWidth="1px"
      borderColor="gray.300"
      borderRadius="full"
      px="2"
      flexShrink="0"
    >
      {SUPPLIER_LABEL[supplier]}
    </Badge>
  );
}
