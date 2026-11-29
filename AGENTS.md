# ShopLedger

## Stack

- Node.js with CommonJS modules and Express 4.
- Browser UI built with HTML, CSS, and plain JavaScript.
- JSON file persistence in `data/db.json`.
- Runtime dependencies are Express and body-parser.

## Module map

- `server.js` creates the Express app, serves `public/`, mounts the API routers, and serves invoices.
- `public/` contains the UI markup, styles, and browser code.
- `routes/` contains the products, orders, customers, and reports API routers.
- `lib/` contains coupon, date, inventory, invoice, ledger, order, pricing, reporting, storage, and tax logic.
- `config.js` contains shop, tax, inventory, and coupon configuration.
- `data/db.json` contains the application data read and written by `lib/store.js`.

## Commands

- `npm start` starts the server with `node server.js`.
- `npm test` runs tests with Node's built-in test runner. Tests are in `test/`.
- `node --test --test-isolation=none` runs the tests and reports each case individually.

## Change rules

- Write characterization tests before changing behaviour.
- Change only the module the ticket is about.
- Tests must never read or write `data/db.json`. Use isolated in-memory data or a temporary test fixture instead.
- Add no dependencies.
