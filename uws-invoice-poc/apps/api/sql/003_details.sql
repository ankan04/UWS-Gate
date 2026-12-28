-- Everything else read from a bill: [{label, group, value, status}]. status "check" means nobody confirmed it.
ALTER TABLE scans ADD COLUMN details JSONB, ADD COLUMN other_text JSONB;
ALTER TABLE invoices ADD COLUMN details JSONB NOT NULL DEFAULT '[]', ADD COLUMN other_text JSONB NOT NULL DEFAULT '[]';
-- Not every invoice comes on a truck or is for one of our companies
ALTER TABLE invoices ALTER COLUMN vehicle_no DROP NOT NULL, ALTER COLUMN buyer_gstin DROP NOT NULL;
