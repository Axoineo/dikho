// The lines a client ordered, oldest first. A purchase order's lines sit in the
// same table and carry the same sales_order_id, so reading by that id alone also
// returns what Dikho pays its vendors. Every read of a sales order's lines goes
// through here, so none of them can forget to leave the purchase lines out.
export function salesOrderLines(client, salesOrderId) {
  return client
    .from('salesorderdocument')
    .select('*')
    .eq('sales_order_id', salesOrderId)
    .is('purchase_order_id', null)
    .order('id', { ascending: true })
}
