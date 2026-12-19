# Internal CRM redesign plan

Status: implemented locally · 2026-12-19 · Web workspace

## Goal and scope

An operator moving from a client to an order, invoice or ledger should know where to look for the page identity, the main action, search, filters, record actions and feedback. A developer adding a module should be able to assemble it from existing components.

Keep the Dikho wordmark, blue accent, compact typography, density preference and light and dark themes. Preserve the permission-filtered navigation order, routes, available commands, keyboard entry points and mobile drawer. This work covers the authenticated React UI. Leave the public site, login, native Flutter screens, printed documents, WhatsApp conversation canvas, business rules, data access, permissions and delivery infrastructure alone. No new services, design dependencies or production activity.

## Findings and references

- Two SVG inventories disagree on the same concepts. Invoices and Journals share an icon. Some lists put several independent action buttons next to a primary action. Long labels compete with the title and overflow narrow screens.
- Many modules already use CrmUi. Users has separate table and search markup, Email has custom page headers and WhatsApp has its own header wrapper. Page spacing, toolbar grouping and selected states need common rules.
- Follow the [Salesforce Lightning list and record hierarchy](https://trailhead.salesforce.com/content/learn/modules/lex_salesforce_basics/lex_salesforce_basics_getting_started) for distinct page and record actions.
- Use [HubSpot record views](https://knowledge.hubspot.com/records/view-and-filter-records) as a reference for keeping search, filters and current results together.
- Use the [Dynamics 365 grid](https://learn.microsoft.com/en-us/dynamics365/sales/work-with-views) as a reference for compact command groups, column controls and pagination. Adapt the patterns to existing features and Dikho branding.

## Implementation sequence

1. Consolidate navigation, page and action symbols into one outline icon library. Give each live destination a distinct, recognisable glyph. Separate work areas subtly in the sidebar, preserve its collapsed and phone modes, and make icon labels discoverable with a keyboard.
2. Establish shared workspace spacing, surfaces, typography, dividers, focus and selected states. Pair the page title with its navigation glyph. Keep supporting text concise, let actions wrap cleanly and keep the primary action labelled.
3. Build an accessible action tray for related utilities such as import and export. Standardise row actions and overflow symbols. Preserve disabled, busy, selection and permission behaviour. Keep destructive actions separate from the primary command.
4. Apply one list layout to clients, vendors, leads, orders, quotes, invoices, catalogue, ledgers and vouchers. Align search, filters, counts, table headers, row emphasis, pagination and bulk selection. Keep wide grids scrollable inside the card. Distinguish a failed load from an empty list.
5. Align shared form cards, persistent action bars, detail panels, dialogs and empty states. Bring Users, Settings, WhatsApp management and optional Email pages into the same hierarchy while retaining specialised editors and inbox layouts.
6. Document reusable page recipes, icon selection, responsive rules and future review checks in [the design guide](DESIGN.md). Record the architectural decision in [decisions](decisions/README.md).
7. Exercise local synthetic previews at desktop and 360px phone widths in both themes. Check navigation, keyboard focus, action names, selection, table overflow, form actions and representative loading, error, empty and restricted states. Run `npm run check`, documentation link and secret checks and `git diff --check`. Record the tested scope and limitations.

## Acceptance and rollback

- Shared visual structure and icons across modules, including a legible collapsed rail and named controls at small sizes.
- Search and actions remain reachable at phone width. Content stays within the workspace except for intentional inner scrollers. Keyboard users can identify the focused control.
- Existing permission checks, handling of failures and confirmations stay in place. No real records, messages or credentials in previews.
- Rollback is a front-end revert of the components, consuming pages and styles as one change. No data migration is involved.

## Implementation and verification

The [design guide](DESIGN.md) now includes the list recipe and desktop and phone
captures. [ADR 0019](decisions/0019-crm-workspace.md) documents how to add pages.
The internal web app keeps the existing blue and uses work areas in the sidebar.
Short desktop windows and the collapsed rail show dividers to conserve space.

- Local Chromium used the CRM and optional Email preview harnesses with synthetic
  data. The layout sweep covered 33 paths at 360 × 800 and 1366 × 900 in light
  and dark mode. Checks covered headings, module glyphs, workspace overflow,
  visible controls and blank action icons. A phone overflow on Users was corrected
  and the repeated sweep passed all 132 combinations.
- A separate 31-check browser run covered the tray, search, filters, bulk selection,
  paging, details, keyboard flyouts, compact sticky headers, the phone drawer,
  row menus, the save bar, viewer and denied views, a simulated campaign load
  failure and retry, contact selection and the phone summary grid. The checks
  ran locally against fixtures and are separate from the repository test suite.
- `npm run check` completed with 50 tests passing, a successful production build
  and a clean source and bundle secret scan. Lint emitted warnings and Vite
  reported large chunks.
- Real devices, live integrations and production were outside this verification.
  No deployment was performed.

## Sales orders follow-up

Scope: the routed web sales list and new, existing and read-only sales order forms.
[ADR 0016](decisions/0016-orders-like-hisabkitab.md) keeps purchase orders on the
same underlying components. Scope the new presentation to sales.

1. Show the count and monetary totals for the filtered results together, with a
   clear exclusion for cancelled orders. Reuse the existing aggregation and
   column choices. Keep loading and failure states distinct from zero.
2. Make status views and counts easy to scan. Keep date, stage, sort, search,
   per-column filtering and saved columns accessible. Provide a quick reset.
3. Fit standard columns and row commands on a laptop. Keep order, client,
   amount and status readable on phones. Preserve selection, PDF, export and
   permission-controlled commands.
4. Group form actions, clarify section headings and improve the line editor.
   Keep the running total and save controls in reach. Distinguish a historic
   saved amount from a recalculation. Retain existing validation and warnings.
5. Exercise desktop and phone layouts in both themes against synthetic records.
   Check filtering, totals, column choices, bulk and row actions, editor
   validation, read-only access and purchase order isolation. Refresh the
   design references and run repository and documentation checks.

No new data requests, calculation changes, document changes or deployment.

### Sales orders verification

Implemented locally on 2026-12-19. See the [design guide and screenshots](DESIGN.md#orders-quotes-invoices-items-and-ledgers).
The first review used mixed statuses in the local preview. The later six-page
pass below supersedes the original visual layout. All examples use fictional data.

- Checked sales list and editor layouts in Chromium in both themes on desktop
  and phone, including widths of 320, 360, 1280 and 1366 pixels. Checked a
  narrower tablet grid and the line editor at the 1241px breakpoint.
- Verified counts, cancelled-order exclusion, sorting, column filters, reset,
  saved columns, the row menu, Escape, bulk selection and offline retry.
- Verified required-field feedback, discard confirmation, a running amount
  after entering quantity and price, focus on the totals heading, a viewer's
  saved historical total and the shared purchase list and form.
- The repository check passed with 50 tests, existing lint and build warnings
  and a clean source and build secret scan. Browser checks were separate.
  No production activity, completed order save, PDF generation or export was
  part of the verification.

## Purchasing, quotes, invoices, catalogue and ledgers

The first sales design uses too much vertical space before the records. The
other lists leave empty search boxes under every heading and put key fields
and actions off the right edge. The next pass covers the six web lists and
their new, existing and read-only editors, including Sales orders for consistency.

1. Build one working surface with a concise title, a named utility tray and a
   clear create action. Put frequently used views with counts above the grid.
   Keep the period or group near search. Reveal extra filters on demand, show
   how many are active and provide a reset. Use a compact phone equivalent.
2. Share the document controls, grid layout and amount summary. Keep vendor,
   client, reference, date, total and status legible. Prioritise invoice
   receipts and due amounts, quote validity and order taxes. Keep secondary tax
   columns available through Columns. Retain saved selections, export columns,
   status rules, sorting, pagination, selection and all existing actions.
3. Give Items a focused default set of catalogue and pricing fields. Identify
   goods and services and surface item codes when available. Make ledger names
   easier to distinguish with account type and group, clearly align balances
   and keep dates and zero-balance controls subject to existing access.
4. Extend shared editor headings, icon trays, line grouping and the jump to
   totals across orders, quotes and invoices. Give item and ledger forms clear
   sections. Preserve payment, stock, historical amount and validation behaviour.
5. Test representative widths and both themes with synthetic data. Exercise
   filters, saved columns, row and bulk actions, restricted views, totals,
   validation and failure recovery. Refresh the guide and captures. Run the
   repository, local link, documentation secret and whitespace checks.

Keep this pass in the React UI and documentation. Leave server access, finance
rules, print output, native screens, stored records and deployment unchanged.
