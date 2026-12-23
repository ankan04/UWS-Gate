-- Several items per bill and several materials per PO. Runs once (see src/db.ts).
CREATE TABLE invoice_items (
  invoice_id  UUID NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  line_no     INTEGER NOT NULL CHECK (line_no > 0),
  material    TEXT NOT NULL,
  hsn         TEXT,
  quantity    NUMERIC(14,3) NOT NULL CHECK (quantity > 0),
  unit        TEXT NOT NULL,
  quantity_kg NUMERIC(14,3), -- empty for units that are counted, such as rolls
  PRIMARY KEY (invoice_id, line_no)
);
INSERT INTO invoice_items (invoice_id, line_no, material, quantity, unit, quantity_kg)
  SELECT id, 1, material, quantity, unit, quantity_kg FROM invoices;

CREATE TABLE purchase_order_items (
  po_no    TEXT NOT NULL REFERENCES purchase_orders(po_no) ON DELETE CASCADE,
  line_no  INTEGER NOT NULL CHECK (line_no > 0),
  material TEXT NOT NULL,
  PRIMARY KEY (po_no, line_no)
);
INSERT INTO purchase_order_items (po_no, line_no, material) SELECT po_no, 1, material FROM purchase_orders;

-- The old single-item columns stay as a safety copy. Nothing reads them or writes to them any more.
ALTER TABLE invoices ALTER COLUMN material DROP NOT NULL, ALTER COLUMN quantity DROP NOT NULL,
  ALTER COLUMN unit DROP NOT NULL, ALTER COLUMN quantity_kg DROP NOT NULL;
ALTER TABLE purchase_orders ALTER COLUMN material DROP NOT NULL;

ALTER TABLE scans ADD COLUMN items JSONB, ADD COLUMN pages INTEGER;
