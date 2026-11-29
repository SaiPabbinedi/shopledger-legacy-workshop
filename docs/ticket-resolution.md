# ShopLedger issue fixes

## Before

The upstream repository has five open issues. Issues #2 and #435 report the same inventory defect. Issue #409 groups several reliability defects observed after the first three tickets were addressed.

| Issue | Observed behavior | Cause |
| --- | --- | --- |
| #1 Invoice totals and GST | Printed invoice totals and GST differed from checkout. | `invoice.js` recalculated tax and coupons using separate rules from `pricing.js`. |
| #2 and #435 Stock and cancellation | Selling the last available unit failed. Cancellation changed the order status without returning sold stock. | Stock validation rejected quantities equal to available stock. Cancellation used the wholesale reservation field and product identifier, while checkout deducted physical stock by product ID. |
| #3 Order history and Khata | Date sorting and filtering compared `DD/MM/YYYY` text. A settlement entered as text concatenated with the existing total. | Dates were normalized back to display order, and settlement arithmetic used the request string directly. |
| #409 Duplicate checkout and settlement | Repeating a submission created duplicate orders, stock deductions, or receipts. | The server did not recognize retried requests, and the UI left submit controls active. |
| #409 Cart preview | An older response could overwrite a newer cart total or refill a cleared cart. | The UI applied every preview response as it arrived. |
| #409 Input, status, credit, and precision | Zero quantity became one, cancelled orders could be created, zero credit limits were ignored, and sub-paisa settlements were accepted. | Request validation was incomplete, zero was treated as a missing credit limit, and settlement amounts were not normalized to paise. |
| #409 GST and coupon allocation | An explicit GST rate was lost at checkout. Rounded line discounts could exceed the cart discount. | Order lines omitted the rate, and each line discount was rounded independently. |
| #409 Other review findings | Pending orders had no dispatch action, network failures had no feedback, and coupon shortcuts were not keyboard controls. Writes could be interrupted or overwrite each other. | The app lacked a dispatch route, XHR failure handlers, native buttons, and guarded atomic file updates. |

## After

- Invoice totals and line GST now use the checkout pricing calculation. Printed lines show discount and taxable value. This fixes current invoices. Existing orders that lack a saved GST rate still depend on the current HSN configuration because their original rate was never recorded.
- Inventory accepts a sale equal to sellable stock and totals repeated product lines before checking stock. Only pending orders can be cancelled, and cancellation restores sold physical stock once.
- Order dates are validated and normalized to ISO order for filtering and sorting. Khata settlements are validated as positive paise amounts and added numerically. Explicit zero credit limits are displayed and enforced.
- Checkout rejects invalid quantities and initial statuses before changing stock or balances. The UI sends idempotency keys for checkout and settlement, and the server returns the original result when a key is retried.
- Cart previews reject invalid quantities and unknown products, and ignore stale responses. The UI reports request failures, disables active submit controls, exposes coupon shortcuts as buttons, and allows staff to mark pending orders as dispatched.
- Checkout saves the effective GST rate on each new order line. Coupon line allocations now sum to the cart discount. JSON writes use an atomic rename, and order, cancellation, dispatch, and settlement writes share a filesystem lock.

## Verification

`npm test` runs 18 tests with in-memory fixtures. The tests cover invoice reconciliation, exact-stock sales, cancellation, order dates, settlement arithmetic, credit limits, request retries, coupon allocation, preview validation, stale previews, network errors, keyboard controls, dispatch, and saved GST rates. Tests do not read or write `data/db.json`.
