import { taxpayerToPartyFields } from './gstin.js'

/**
 * A client, a company we sell to, described for ./partyRecord.js and the screens in
 * src/features/parties.
 *
 * The billing address in use lives in the clients columns (the Android app and the Email
 * Hub use them). Further billing addresses and all shipping addresses are rows of
 * client_addresses.
 */
export const CLIENT = {
  one: 'client',
  many: 'clients',
  orders: 'sales orders',

  // Its table, the rows that belong to it, and what an export needs of them.
  table: 'clients',
  parts: ['client_addresses', 'client_opening_bills', 'client_documents'],
  exported: '*, client_addresses(*)',
  documents: { table: 'client_documents', owner: 'client_id', folder: 'clients_documents' },
  remove: 'delete_clients',

  fields: { designation: '' },
  phone: Number,
  billTypes: [
    { value: 'sale', label: 'Sale', sign: 1 },
    { value: 'sale_return', label: 'Sale return', sign: -1 },
    { value: 'debit_note', label: 'Debit note', sign: 1 },
    { value: 'credit_note', label: 'Credit note', sign: -1 },
  ],
  owing: 'debit',
  settled: 'Received',
  shipping: { noun: 'shipping', use: 'ship to', here: 'Ship here' },

  fromDirectory: taxpayerToPartyFields,

  read: ({ client_addresses: addresses, client_opening_bills: bills, client_documents: documents, ...client }) => ({ ...client, addresses, bills, documents }),

  /** The database function that saves one, and what it takes. */
  save: (id, { party, addresses, bills }) => ['save_client', { p_id: id, p_client: party, p_addresses: addresses, p_bills: bills }],
}
