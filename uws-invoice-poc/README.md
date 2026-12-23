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

Settings (environment variables): `DATABASE_URL`, `OCR_URL`, `PHOTO_DIR`, `PORT`.

## Where things are
| Folder | What |
|---|---|
| `apps/gate-web` | Guard's screen (React + Vite). `src/pages` one file per screen, `src/components` shared parts, `src/styles/tokens.css` colours, type and sizes |
| `apps/api` | Express: routes -> services -> repositories |
| `apps/ocr` | Python: rotate, read text three times, read QR. Knows nothing about invoices |
| `packages/domain` | Field picking, format checks, voting, PO matching. Plain TypeScript with tests (`npm test`) |

Demo companies and POs are at the bottom of `apps/api/sql/001_init.sql`.

## How a field gets its status
- **ok**: all three reads agree, or it came from the QR, or it matches the PO list
- **check**: the reads differ or a rule failed; the guard must confirm it
- **missing**: not found; the guard types it

## PDFs
Only page 1 is read; the guard is told when there are more pages. PDFs with a password and Word/Excel files are refused with a message.
OCR service tests: `pip install -r requirements-dev.txt`, then `python -m pytest` in `apps/ocr`.

## Not in this POC
Login, offline use, QR signature check, SAP, several bills per visit, handwritten bills.
There is no login, so keep it on a private network.
