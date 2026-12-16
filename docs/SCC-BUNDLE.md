# SCC bundle

The SCC bundle is one JSON file that holds a day's SCC Delivery Hub data. A pipeline pulls the hub, builds the bundle with `npm run scc:bundle`, and puts it in a private Google Drive folder. The app reads the newest bundle. All values in this document are synthetic (stores 1001-1003, invoices like MN0000101).

The type, validator and builder live in `lib/scc/bundle.ts` (no React or DOM imports). The CLI is `scripts/scc-bundle.ts`.

## Build a bundle

```
npm run scc:bundle -- <rawDir> <out.json>
```

It reads `<rawDir>`, reuses the app's parsers, validates the result with `validateSccBundle`, and writes compact JSON. It prints counts and file names only, never file contents. Works on Node 20 or newer.

Exit code 0 on success. Exit code 1, with a plain-English message on stderr, when: the arguments are missing, the raw folder is missing, `manifest.json` is missing or invalid, no My Orders file is found, a file cannot be read or is the wrong type, or the bundle fails validation.

### Raw directory shape

```
<rawDir>/manifest.json          { "pulledAt": "2026-01-19T12:02:00Z", "periodStart": "2026-01-05", "periodEnd": "2026-01-19", "stores": ["1001","1002"] }
<rawDir>/<anything>.xlsx        My Orders export, and the Credit Request list export
<rawDir>/invoices/*.pdf         invoice PDFs
<rawDir>/credit-items/*.xlsx    one Credit Request Items export per credit request
```

- `stores` in the manifest is optional. When absent, stores are derived from the orders, invoices and credit list.
- Top-level `.xlsx` files are classified by their content, never by file name. At least one must be a My Orders export. Other Excel files at the top level (for example a worksheet) are skipped with a note.
- Raw folders are real data. `/raw/` and `/scc-*.json` are in `.gitignore`.

### Real layout written by the pipeline (also supported)

```
<rawDir>/manifest.json
<rawDir>/my_orders/My_Order_<store>.xlsx                             one My Orders export per store
<rawDir>/my_orders_totals.json                                       Total $ per order (the export omits it)
<rawDir>/invoices/INV_<SCC>_<invoice>.pdf
<rawDir>/credit_requests/Store Credit Request Details_<store>.xlsx   one credit list per store
<rawDir>/credit-items/<CR No>.xlsx                                   one Credit Request Items file per credit request
```

- The manifest may carry extra keys (`periodLabel`, `orderDateRange`, and so on); they are ignored. `stores` may be strings or objects: only `stores[].store` is read, so DM names and per-store counts never reach the bundle.
- `pulledAt` may carry a UTC offset (`2026-01-19T06:02:00-06:00`). It is written to the bundle as UTC with a `Z`.
- `my_orders_totals.json` is a list of `{ store, orderDate, invoice, salesOrder, status, totalDollars, scc }`. Each total is merged into `orders[].totalDollars`, matched by store + invoice, else store + sales order. An order with no match gets `null`.
- The Food SUBTOTAL always comes from the invoice PDF, never from Total $. When Total $ and the PDF TOTAL AMOUNT DUE differ by more than $0.01, a warning is added to the bundle and nothing fails.
- An order with no invoice yet is kept (empty `invoice`, no PDF). A PDF with no matching order is only a warning.
- The store comes from the file content; the file name is only a fallback when a row has no store.
- Both layouts can be mixed in one folder.

## Schema (version 1)

Dates are ISO `YYYY-MM-DD`. Timestamps are ISO 8601 UTC ending in `Z`. Money is a number in dollars. Store numbers have no leading zeros.

| Field | Type | Notes |
| --- | --- | --- |
| `version` | `1` | Literal. Any other value is rejected. |
| `pulledAt` | text | When the pipeline pulled the hub, for example `2026-01-19T12:02:00Z`. |
| `periodStart` | date | Start of the period-to-date window. Not after `periodEnd`. |
| `periodEnd` | date | End of the window (usually the pull date). |
| `stores` | list of text | Stores covered. Sorted (numeric order), unique, no leading zeros. |
| `orders` | list of `OrderRow` | My Orders rows. Each may carry `totalDollars` (number or null, the order's Total $ from `my_orders_totals.json`). The field is additive: version stays 1 and bundles without it stay valid. |
| `invoices` | list of `InvoicePdf` | One per invoice PDF: `invoiceNo`, `invoiceDate`, `store`, `foodSubtotal`, `nonFoodSubtotal`, `totalTaxes`, `totalDue`. |
| `creditList` | list of `CreditRequestRow` | Credit Request list rows. May be empty. |
| `creditItems` | list of `CreditItemRow` | Credit item rows from every Credit Request Items file, as one flat list. May be empty. |
| `warnings` | list of text | Parser warnings in plain English, prefixed with the file name. Optional, defaults to `[]`. |

The row types are the same TypeScript types the parsers return (`OrderRow`, `InvoicePdf`, `CreditRequestRow`, `CreditItemRow` in `lib/types.ts`). Every field of a row is required. A field that can be empty in the type (`string | null`, `number | null`) must still be present, as `null`.

### Example

```json
{
  "version": 1,
  "pulledAt": "2026-01-19T12:02:00Z",
  "periodStart": "2026-01-05",
  "periodEnd": "2026-01-19",
  "stores": ["1001", "1002"],
  "orders": [
    { "orderDate": "2026-01-06", "store": "1001", "orderStatus": "Complete", "invoice": "MN0000101", "salesOrder": "SO1", "stockShortage": "No Shortage", "scc": "MN" }
  ],
  "invoices": [
    { "invoiceNo": "MN0000101", "invoiceDate": "2026-01-06", "store": "1001", "foodSubtotal": 1234.56, "nonFoodSubtotal": 5, "totalTaxes": 0, "totalDue": 1239.56 }
  ],
  "creditList": [
    { "store": "1001", "submittedDate": "2026-01-09", "crNo": "700001", "status": "Issued", "invoice": "MN0000101", "salesOrderNo": "SO1", "invoiceDate": "2026-01-06", "totalEstCrAmt": 95, "totalItemsRequested": 2 }
  ],
  "creditItems": [
    { "status": "Approved", "approvedQty": 1, "crQty": 1, "approvedAmt": 80, "creditInvoiceNo": "MN0000201", "itemDescription": "Synthetic cheese", "item": "A", "uom": "CS", "creditType": "", "estCrAmt": 80, "totalQty": 1, "estTax": null, "unitPrice": 80, "openQty": null }
  ],
  "warnings": []
}
```

## Validation

`validateSccBundle(unknown)` returns a result and never throws. It rejects: a wrong or missing `version`, missing or wrongly typed fields, bad dates and timestamps, lists that are not lists, money values that are not plain finite numbers (strings, NaN, Infinity, or larger than 1e9 in size), stores that are not normalized, sorted and unique, and unknown top-level fields. Messages name the failing field, for example `orders[3].invoice must be text`. Nothing is returned unless every field passes, so a bad file is never partly loaded. Unknown fields inside a row are dropped, not rejected.

## Determinism

`buildSccBundle` removes duplicates by natural key (keeping the first row) and sorts each list by it, so the same input always gives the same bytes:

| List | Natural key |
| --- | --- |
| `orders` | invoice + store (store + sales order when the invoice is empty) |
| `invoices` | invoiceNo |
| `creditList` | crNo |
| `creditItems` | creditInvoiceNo + item |

Row fields are written in a fixed order. `warnings` are de-duplicated and sorted.

## Versioning

- Additive changes that old readers can ignore (a new optional field inside a row) keep version 1.
- Any breaking change (renamed or removed field, changed meaning, new required top-level field) bumps `version`. The app rejects unknown versions with a clear message ("This SCC bundle has version 2, but this app reads version 1").
- The top level is strict: an unknown top-level field is rejected, so adding one is a breaking change.

## File naming

Name the file `scc-YYYY-MM-DD.json` (the pull date). When the app reads the Drive folder, the newest `scc-*.json` by Drive `modifiedTime` wins.
