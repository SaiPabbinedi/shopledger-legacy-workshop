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
| #409 Follow-up journey checks | A lost response followed by an edit could confirm the old order or payment. Failed previews kept old amounts. Fractional quantities were silently truncated. | The browser reused the previous request key with new input, kept the last displayed prices, and parsed quantities as integers. |
| #409 Follow-up billing and recovery checks | Configuration changes affected old invoices, an explicit 1% could print as 100%, small lines could go negative after a coupon, and a crashed writer blocked fresh transactions. | Invoices recalculated recorded amounts, the saved GST field was ambiguous, the last line absorbed rounding, and the lock expired by age alone. |

## After

- New invoices use the line amounts saved at checkout. Older invoices keep the recorded summary and label reconstructed line details. When the current calculation disagrees with the saved summary, original line details are shown as unavailable.
- Inventory accepts a sale equal to sellable stock and totals repeated product lines before checking stock. Only pending orders can be cancelled, and cancellation restores sold physical stock once.
- Order dates are validated and normalized to ISO order for filtering and sorting. Khata settlements are validated as positive paise amounts and added numerically. Explicit zero credit limits are displayed and enforced.
- Checkout rejects invalid quantities and initial statuses before changing stock or balances. If an order or payment response is lost, its confirmation button resends the original input and preserves any edits. The server rejects a reused request key with different input.
- Cart previews reject invalid quantities and unknown products, and ignore stale responses. Failed previews clear the displayed prices and offer a retry. The UI uses whole quantities, exposes coupon shortcuts as buttons, and allows staff to mark pending orders as dispatched.
- Coupon discounts are allocated in paise across the lines. JSON writes use an atomic rename. A surviving process can reclaim the lock as soon as it detects the writer has exited.

## Verification

`npm test` covers invoice reconciliation, inventory, dates, credit, request retries, coupon allocations, cart previews, dispatch, and crash recovery. The tests use in-memory data or temporary fixtures.

## Try the user journeys

Run this from the project directory to try the local changes with a fresh copy of the workshop data.

```bash
demo=$(mktemp -d)
cp -R lib routes public config.js server.js "$demo/"
mkdir "$demo/data"
git show HEAD:data/db.json > "$demo/data/db.json"
ln -s "$PWD/node_modules" "$demo/node_modules"
(cd "$demo" && node -e 'require("./server").listen(3010, "127.0.0.1")')
```

Open `http://127.0.0.1:3010`.

1. **Check a legacy invoice.** Open **Inventory & GST Audit** and choose order **#1002**. The total is ₹963.90 and the GST is ₹45.90. The invoice labels reconstructed line details.
2. **Place and dispatch an order.** Add one bag of **GRN-001** and apply **SAVE10**. The cart shows ₹604.80, including ₹28.80 GST. Choose **Pending Dispatch**, place the order, and open its invoice. In **Order History**, choose **Mark Dispatched** for the new order.
3. **Check stock and cancellations.** Sell one unit each of **DRY-001** and **SPC-001**. Both now show zero sellable units. In **Order History**, cancel pending order **#1007**. This restores two units each of ghee and sunflower oil.
4. **Filter orders and record a payment.** Filter **Order History** from January 1 through January 31, 2022. It shows #1004, #1003, and #1002 in that order. On fresh data, a ₹500 payment for Meera Joshi changes her due balance from ₹1,232.01 to ₹732.01.
5. **Try an invalid quantity and a failed preview.** Type `1.5` in a quantity field and check that checkout asks for a whole number. In Chrome DevTools, set **Network** to **Offline** and change a valid quantity. The cart clears the prices. Switch back online and use **Retry price preview**.
6. **Recover an interrupted submission.** With a valid cart total or a filled Khata payment, go offline and submit. When the connection returns, use **Confirm previous order** or **Confirm previous payment**. This retries the original details and keeps any edits you made in the meantime. Check the order history or receipts for one saved transaction.
