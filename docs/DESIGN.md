# Interface design rules

The internal web CRM uses quiet surfaces, thin dividers, compact controls and
one prominent blue action. Every module starts with a recognisable identity.
Related utilities sit together, and the main working area keeps the controls
for a record set directly above it.

The tokens live in [`src/index.css`](../src/index.css) (`:root` and
`[data-theme="dark"]`) and [`src/components/crm/crm.css`](../src/components/crm/crm.css)
(`--crm-*`). Shared React pieces are in
[`src/components/crm/CrmUi.jsx`](../src/components/crm/CrmUi.jsx). Prefer them
to page-specific styles.

## Building a new workspace page

Start with the operator's main task. A module should identify the records, put the
most common action within reach and leave room for the records themselves.
[ADR 0019](decisions/0019-crm-workspace.md) records the component boundaries.
The [redesign plan](CRM-REDESIGN-PLAN.md) includes the reference workflows.

| Task | Shared structure | Working example |
| --- | --- | --- |
| Find, compare or select records | `PageHeader`, `RecordList`, toolbar or `BulkBar`, scroll area, `Pagination` | [Clients and vendors](../src/features/parties/PartyPage.jsx) |
| Compare amounts across many columns | Same list, `crm-table--wide`, sticky name, right-aligned numbers | [Orders](../src/features/orders/OrdersPage.jsx) |
| Review a record without losing the list | `DetailsPanel`, `Section`, `KeyValues`, contact actions | [Leads](../src/features/leads/LeadsPage.jsx) |
| Enter a long record | `FormPage`, `FormCard`, labelled fields, persistent actions | [Form components](../src/components/crm/FormPage.jsx) |
| Adjust preferences | Page header, local section links, labelled setting rows | [Settings](../src/features/settings/SettingsPage.jsx) |
| Review performance | Page header, period selector, figures and charts with table alternatives | [WhatsApp overview](../src/features/whatsapp/WhatsAppDashboard.jsx) |

### Navigation and icons

1. Add display metadata to [workspaceNavigation.js](../src/components/workspaceNavigation.js).
   Use one clear noun for the destination. Nested paths inherit the parent icon.
   Register a more specific path first when the page needs its own glyph.
   Keep the route and permission model in their existing files.
2. Choose an outline from [Icon.jsx](../src/components/Icon.jsx). New drawings
   use a 24-unit view box, currentColor, rounded joins and a 1.8 stroke.
   Navigation uses 20px, module tiles 23px, commands 16px. Reserve the three-line
   menu for navigation and the three dots for more actions on a record.
3. Keep action labels visible. Group related buttons with a named `ActionTray`.
   At phone width, three or more commands stack the icon above the text. A row
   icon alone needs a specific accessible name such as “Edit Acme”, plus a
   short tooltip. The SVG itself is decorative.

### Record list recipe

Use this JSX structure inside a routed feature. The feature supplies the slots
and handles data and permissions. Omit unsupported commands and optional slots.

```jsx
<div className="crm-page">
  <PageHeader title={title} subtitle={summary}>
    <ActionTray label="List actions">{utilities}</ActionTray>
    {primaryAction}
  </PageHeader>
  <RecordList tools={
    <>
      {selection ? bulkBar : (
        <div className="crm-toolbar">
          <SearchField value={query} onChange={setQuery} label={searchLabel} />
          {filters}
          {!loading && !error && count}
        </div>
      )}
      {feedback}
    </>
  }>
    <div className="crm-table-scroll">{table}</div>
    {!error && pagination}
  </RecordList>
</div>
```

Use `crm-page-inset` for management screens that need their own vertical layout.
`--crm-page-inset` controls the horizontal inset inside the workspace gutter.
`--crm-stack` separates page sections. Keep controls and results in the same card.
Place menus where they can escape the scroll area. Keep the error message above
the records and use `ListLoadError` for retry inside the table. An empty search
can offer to clear the filters. A first-use action requires the same permission
as the header action.

### Orders, quotes, invoices, items and ledgers

Use [RecordTools](../src/components/crm/RecordTools.jsx) inside `RecordList`
for these full lists. Keep the title short, group secondary actions and place
the main create button at the right. Show view counts after the other filters
have run. The phone selector uses the same counts. Keep filters collapsed until
requested and show the number of active column filters on the button.

| Workspace | Default emphasis | Synthetic preview |
| --- | --- | --- |
| Sales orders | Client, date, tax and fulfilment | [Desktop](assets/screenshots/sales-orders-workspace.png) · [Phone](assets/screenshots/sales-orders-phone.png) |
| Purchase orders | Vendor, date, tax and order status | [List](assets/screenshots/crm-purchase-orders.png) |
| Estimates and quotes | Document type, client, validity and billing progress | [List](assets/screenshots/crm-quotes.png) |
| Invoices | Amount, received, due and payment status | [List](assets/screenshots/crm-invoices.png) |
| Items | Goods or services, unit, GST and sale price | [List](assets/screenshots/crm-items.png) |
| Ledgers | Account type, group, opening and permitted closing balances | [List](assets/screenshots/crm-ledgers.png) |

- [Saved columns](../src/components/crm/useRecordColumns.js) are a browser
  preference. Pass only columns the person may see. Keep the identifying column
  locked. Removing columns clears their filters and sort. Reset clears filters
  without changing the chosen columns. The document period returns to the
  current financial year. Restore defaults with **Columns → Standard columns → Apply**.
- Use the [shared document grid](../src/features/orders/DocumentList.jsx)
  for orders, quotes and invoices. Place totals below the records and above
  pagination. Sum visible money fields across all matching pages and explain
  cancellation exclusions. Hide totals on load failure. Document search checks
  the existing searchable fields even when their columns are hidden.
- Keep the identifier and row commands pinned on wide tables. Stack the party
  with the reference on phones. Show the status under the amount, or under the
  reference if the amount is hidden.
- Use the [editor actions](../src/features/orders/DocumentActions.jsx) to group
  navigation, PDF and settings. Keep the running amount in the save bar and
  move focus to the breakdown on activation. Label recalculated historical
  totals and retain the saved amount for read-only orders. Use labelled
  sections and number each line on narrow screens.

[Order editor](assets/screenshots/sales-order-editor.png) ·
[Invoice editor](assets/screenshots/crm-invoice-editor.png) ·
[Item editor](assets/screenshots/crm-item-editor.png)

### Visual review

These local browser captures use fictional records. The desktop example shows
the utility tray beside the primary action. The phone example shows the same
hierarchy with four utilities in dark mode.

![Clients list with navigation, search, filters and actions](assets/screenshots/crm-clients-desktop.png)

![Items list in the phone layout](assets/screenshots/crm-items-phone.png)

Use the [CRM preview](../scripts/preview/crm.html) with `npm run dev` and
`/scripts/preview/crm.html?page=/clients`. Add `&theme=dark` or `&role=viewer`.
Check 360px and desktop widths, both themes, compact density, long names, the
collapsed rail, tab order, Escape, selection and the save bar. A wide grid may
scroll within its card. The workspace must fit the viewport.

## Colour

- Use `--workspace-page` behind the CRM, `--page` behind detail sections, `--surface` for cards, panels
  and dialogs, `--crm-subtle` for tiles and read-only values, `--crm-fill`
  for the chosen option of a segmented control.
- Text: `--text` for content, `--muted` for labels and secondary lines (at
  least 5:1 on every light surface), `--crm-placeholder` only inside inputs.
- Use `--workspace-rule` around record cards, `--crm-border-strong` around inputs,
  `--line` between sections and `--line-soft` between rows. Table headers use `--crm-head-bg`.
- Dikho blue is the only accent: the main button (`--brand-blue`), the
  selected navigation item (`--brand-blue-soft` with `--brand-ink`), links
  and focus. Blue text always uses `--brand-ink`.
- Colour otherwise only means status: green active or done, amber pending,
  red failed or suspended, blue approved or information, purple developer.
- Every colour has a dark-mode value. Check contrast in both themes: 4.5:1
  for text, 3:1 for large text and control outlines.

## Type

Google Sans Text for the interface, Google Sans for titles.

| Use | Size | Token |
| --- | --- | --- |
| Labels, table headers, secondary lines, hints | 12px | `--crm-text-xs`, `--crm-text-sm` |
| Body, table cells, inputs, buttons | 13px | `--crm-text-md` |
| Panel and dialog titles | 15px | `--crm-text-lg` |
| Hero figures | 18px | `--crm-text-xl` |
| Page titles | 20px | `--crm-text-2xl` |

Two weights only: 400 and 500. Sentence case everywhere, including table
headers, buttons and navigation. No all-capitals labels above titles.
Fixed-width figures (`.crm-mono`) for order numbers, GSTIN, PAN and account
numbers.

## Shape and size

- Corners: 8px on controls, 12px on cards and dialogs, round on pills.
- Controls: buttons 32px (28px small), inputs and selects 34px, segmented
  options 26px. Outlined buttons by default; one filled primary per view;
  red only to confirm deleting, suspending or similar.
- No shadows on cards. Floating layers (details panel, dialogs, popovers,
  toasts) keep a soft shadow so they read as above the page.

## Patterns

- **Sidebar** groups permitted destinations under Sales, Purchasing, Finance,
  Communication and Administration. Empty groups disappear. The rail and short
  desktop windows use dividers in place of group headings. WhatsApp and Email
  expand to show their pages. The footer holds help and the account.
- **Sign-in:** one plain card centred on the page, nothing beside it.
- **People:** initials on the soft brand tint, never a bright colour per
  person (lists, chat headers, panels).
- **Page header** pairs a blue module tile with the title and a short description.
  Actions sit on the right and wrap as a group on phones.
- **Toolbar:** search (with icon), filters, then the record count.
- **Tables** have muted 12px headings and a quieter second line in each cell.
  Rows are 48px tall or 40px in compact density. A blue tint identifies open
  and selected rows. Pagination sits in the card footer.
- **Details panel:** a header (title, status, actions), then sections whose
  12px muted title sits above a card of label-left, value-right rows. On phones
  it covers the page and its actions get a row of their own, so anything that
  goes wrong in it is said inside it.
- **Form dialog:** sections with a 13px title, 12px muted field labels above
  inputs, rarely used fields under "More details", and a footer that stays
  in view with any total on the left and Cancel plus the main action on the
  right.
- **Form page (`FormPage`):** a long form on a page of its own: cards one under the
  other, and a bar that stays at the bottom with Save, Save and new, and Back. Leaving
  with something unsaved asks first, except by the browser's own Back button. Ledgers,
  clients, vendors and items use it; parts of a card have a 12px muted title.
- **Receipts, payments, journals:** one list and one form for all three
  (`src/features/vouchers/`), told apart by `VOUCHER_KINDS`.
- **Column search** belongs on lists loaded in full, including ledgers, items and orders.
- **Wide table (`crm-table--wide`):** scrolls sideways in its card with the name column
  fixed. The fixed column needs a solid ground under the hover and ticked tints. Columns
  are chosen in a dialog and kept in the browser.
- **Settings and similar:** cards of rows, the setting's name and hint on
  the left and its control on the right.
- **Status:** small round pill, tinted, no dot.
- **Empty state:** an icon, a short title, one line, one action. A list that
  could not load is not an empty one: it shows no count, says why above the
  table and offers "Try again".
- **Dropdown with search (`SearchableSelect`):** names that start with the typed
  text come first, Enter picks the first one. A list cut short says how many
  more there are.
- **Toast:** bottom centre, round, three seconds.
- **Phones (768px and below):** a 52px top bar (menu button, logo) sits
  above the page; the menu opens the sidebar as a drawer over the page,
  which closes on navigation, on its backdrop, on its close button and on
  Escape. Pages stack to one column and must not scroll sideways at 360px
  (a wide table may scroll inside its own card). Fields are 16px there, or
  iOS zooms into each one. Any height or max-height in `vh` (shell,
  dialogs, full-screen pages) is followed by the same value in `dvh`,
  because `100vh` runs under the address bar and hides the bottom of the
  screen, often a dialog's buttons.
- **Phone tap targets (760px and below):** CRM buttons and pagination grow to
  40px high (`.crm-btn--sm` to 36px) in `crm.css`. The desktop density stays as it
  is. Row links stay smaller because the whole row is the tap target.

## Rules that still apply

- Labelled inputs carry no example text; hints go below the box.
- No em dashes in on-screen text.
- Tailwind's preflight is off, so a `<button>` needs its colour and
  background set. Tailwind border classes (`border`, `border-b` and the
  others listed in `src/tailwind.css`) get their style, zero default width
  and colour from one rule there; a new width class needs adding to it.
- Declare `-webkit-backdrop-filter` before `backdrop-filter`.
- The corporate gifting page keeps its own fixed-light design.
