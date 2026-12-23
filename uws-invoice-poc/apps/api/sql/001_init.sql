CREATE TABLE IF NOT EXISTS companies (
  gstin TEXT PRIMARY KEY,
  name  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS purchase_orders (
  po_no         TEXT PRIMARY KEY,
  company_gstin TEXT NOT NULL REFERENCES companies(gstin),
  supplier      TEXT NOT NULL,
  material      TEXT NOT NULL
);
-- What the machine read. Never changed after insert.
CREATE TABLE IF NOT EXISTS scans (
  id         UUID PRIMARY KEY,
  photo      TEXT NOT NULL,
  upright    TEXT NOT NULL,
  ocr        JSONB NOT NULL,
  fields     JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- What the guard confirmed.
CREATE TABLE IF NOT EXISTS invoices (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scan_id        UUID NOT NULL UNIQUE REFERENCES scans(id),
  supplier       TEXT NOT NULL,
  supplier_gstin TEXT,
  buyer_gstin    TEXT NOT NULL REFERENCES companies(gstin),
  invoice_no     TEXT NOT NULL,
  invoice_date   DATE NOT NULL,
  po_no          TEXT,
  po_matched     BOOLEAN NOT NULL,
  vehicle_no     TEXT NOT NULL,
  eway_bill_no   TEXT,
  material       TEXT NOT NULL,
  quantity       NUMERIC(14,3) NOT NULL CHECK (quantity > 0),
  unit           TEXT NOT NULL,
  quantity_kg    NUMERIC(14,3) NOT NULL,
  edits          JSONB NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS invoices_no_duplicates ON invoices (lower(supplier), upper(invoice_no));

-- Demo data, taken from the two sample bills. Replace with Synthite's real lists.
INSERT INTO companies VALUES
  ('32AADCS5616E1ZQ', 'Synthite Industries Private Limited'),
  ('32AAFCK3763N1Z9', 'Intergrow Brands Private Limited')
ON CONFLICT DO NOTHING;
INSERT INTO purchase_orders VALUES
  ('4500127189', '32AADCS5616E1ZQ', 'Elma Biofuels', 'Wood Chips'),
  ('4500036560', '32AAFCK3763N1Z9', 'Strecken India Manufacturing Company', 'LDPE Shrink Film 300 mm x 50 micron')
ON CONFLICT DO NOTHING;
