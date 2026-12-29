# UWS invoice scan POC

Photo or PDF of a supplier bill in, checked and saved invoice details out. Everything runs on your own machine.

## Run with Docker
    docker compose up --build
Open http://localhost:8080. On a phone, use `http://<your PC's IP>:8080` on the same Wi-Fi.

## Run without Docker
Needs Node 22, Python 3.12 (not 3.13: pip would pick an old OCR version) and PostgreSQL 16.

    # once
    createuser uws -P            # password: uws
    createdb -O uws uws
    npm install
    python3.12 -m venv .venv
    .venv/bin/pip install -r apps/ocr/requirements.txt     # Windows: .venv\Scripts\pip

    # three terminals
    cd apps/ocr && ../../.venv/bin/python -m uvicorn main:app --port 8000
    npm run api                  # http://localhost:4000
    npm run web                  # http://localhost:5173

Settings (environment variables): `DATABASE_URL`, `OCR_URL`, `PHOTO_DIR`, `PORT`, `READ_ITEMS`.

## Where things are
| Folder | What |
|---|---|
| `apps/gate-web` | Guard's screen (React + Vite). `src/pages` one file per screen, `src/components` shared parts, `src/styles/tokens.css` colours, type and sizes |
| `apps/api` | Express: routes -> services -> repositories |
| `apps/ocr` | Python: rotate, read text three times, read QR. Knows nothing about invoices |
| `packages/domain` | Field picking, format checks, voting, PO matching. Plain TypeScript with tests (`npm test`; `DAMAGE_RUNS=5000 npm test` for a longer random damage test). `items.ts` finds every item row |

Demo companies and POs are at the bottom of `apps/api/sql/001_init.sql`.

## How a field gets its status
- **ok**: all three reads agree, or it came from the QR, or it matches the PO list
- **check**: the reads differ or a rule failed; the guard must confirm it
- **missing**: not found; the guard types it

## What is read
- **Main details**: supplier, GSTINs, invoice number and date, PO, vehicle, e-way bill. Supplier, invoice number and invoice date are required; a missing vehicle or company gives a warning
- **Also kept** (`packages/domain/src/details.ts`): invoice details (due date, terms, order numbers, reference), contacts and tax numbers. These never stop a bill being saved; ones nobody confirmed are saved as "Not checked"
- **Dropped**: addresses, transport, money, bank details, labels it does not know, and text with no label. Set `READ_ALL_DETAILS=on` for the API to keep them. Money is then ok only if it adds up: total before tax + tax + charges = grand total
- **Item rows are skipped**, and so is the total quantity. Set `READ_ITEMS=on` for the API to read items again (page 1 only)

## Photos
- Tilted photos are made level before reading, so a value is not matched to the label of the row above
- `packages/domain/src/tidy.ts` takes apart two things read as one box, and tells the buyer's block from the seller's
- Text that touches the edge of the photo is flagged as cut off. If one of the three reads shows other digits in the same place, the value is flagged too
- E-invoice QR codes are tried on every scan, but need a sharp full-size photo or a close-up. At 1280 px (WhatsApp) they cannot be read

## PDFs
The first 5 pages are read, about 5 to 10 seconds each on a laptop. The models run on OpenVINO; the first scan after a start is slower. PDFs with a password and Word/Excel files are refused with a message.
OCR service tests: `pip install -r requirements-dev.txt`, then `python -m pytest` in `apps/ocr`.

## Labels and dates it understands
A label and its value can be in separate boxes or the same one ("Invoice No. 1213 Dated 18-Dec-26"), for the invoice number and date, PO, vehicle and e-way bill numbers. Label names are in `packages/domain/src/labels.ts`.
Dates can be `18-Dec-26`, `25th Jan 2016`, `January 25, 2016` or `2016-01-25`. Dates in numbers only are day/month/year.

## How the item list gets its status (only with `READ_ITEMS=on`)
- **ok**: the item amounts add up to the total before tax (within 1 rupee), or the QR item count matches, and nothing disagrees
- **check**: anything else. The guard must count the items and confirm. Changing a row afterwards asks again
- Serial numbers and weight totals can only show that something is missing. They never prove the list is complete
- Freight or discount lines, or an amount that cannot be read, mean the money proves nothing

Items counted in NOS, PCS, ROLL, BAG or BOX have no weight, so a bill with any of them shows its total as "partly known".

## Database changes
Files in `apps/api/sql` run once each, in order, when the API starts. Items live in `invoice_items` and `purchase_order_items`.
The old single-item columns on `invoices` and `purchase_orders` are a safety copy and are no longer read or written.

API tests need a throwaway database with "test" in its name, which they wipe:
`TEST_DATABASE_URL=postgres://user:pass@localhost:5432/uws_test npm run test:api`

## Not in this POC
Login, offline use, QR signature check, SAP, several bills per visit, handwritten bills.
There is no login, so keep it on a private network.
