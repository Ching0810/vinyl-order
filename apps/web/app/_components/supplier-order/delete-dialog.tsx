'use client';

import type { SupplierOrder } from '@vinyl-order/shared';

import ConfirmDialog from '@/components/ui/confirm-dialog';
import { HttpError } from '@/lib/core/http';
import { SUPPLIER_LABEL } from '@/lib/utils/supplier-order';
import { useDeleteSupplierOrder } from '@/services/queries/supplier-orders/useDeleteSupplierOrder';

/**
 * Asks before deleting an order, and deletes it: shared by the order's menu
 * and the button on its own page, so both ask and answer the same way.
 *
 * @param order - the order to delete
 * @param open - whether it's showing
 * @param onClose - called when it should close: answered, or backed out of
 * @param onFailure - show why it wasn't deleted
 * @param onDeleted - once the order is gone
 */
export default function DeleteSupplierOrderDialog({
  order,
  open,
  onClose,
  onFailure,
  onDeleted,
}: {
  order: SupplierOrder;
  open: boolean;
  onClose: () => void;
  onFailure: (message: string) => void;
  onDeleted?: () => void;
}) {
  const deleteMutation = useDeleteSupplierOrder();

  const remove = () =>
    deleteMutation.mutate(order.id, {
      onSuccess: () => onDeleted?.(),
      // A 404 means it's already gone, which is what was asked for.
      onError: (error) =>
        error instanceof HttpError && error.status === 404
          ? onDeleted?.()
          : onFailure("Couldn't delete the order. Please try again."),
      onSettled: onClose,
    });

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(isOpen) => (isOpen ? null : onClose())}
      title="Delete this order?"
      body={`${SUPPLIER_LABEL[order.supplier]} order ${order.orderNumber} and its records will be removed from your list. This can't be undone.`}
      confirmLabel="Delete"
      pending={deleteMutation.isPending}
      onConfirm={remove}
    />
  );
}
