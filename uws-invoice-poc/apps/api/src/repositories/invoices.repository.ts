import type { Fields, ItemList, OcrResult } from "@uws/domain";
import { pool, transaction } from "../db";

export interface Scan { id: string; photo: string; upright: string; ocr: OcrResult; fields: Fields; items: ItemList | null; pages: number | null }
/** One thing the guard changed. `item` is the row number on the bill. */
export interface Edit { field: string; item?: number; read: string; saved: string }

export async function insertScan(s: Scan) {
  await pool.query("INSERT INTO scans (id, photo, upright, ocr, fields, items, pages) VALUES ($1,$2,$3,$4,$5,$6,$7)",
    [s.id, s.photo, s.upright, JSON.stringify(s.ocr), JSON.stringify(s.fields), JSON.stringify(s.items), s.pages]);
}

export async function findScan(id: string): Promise<Scan | undefined> {
  return (await pool.query("SELECT id, photo, upright, ocr, fields, items, pages FROM scans WHERE id = $1", [id])).rows[0];
}

export interface NewInvoice {
  scanId: string; supplier: string; supplierGstin: string | null; buyerGstin: string; invoiceNo: string; invoiceDate: string;
  poNo: string | null; poMatched: boolean; vehicleNo: string; ewayBillNo: string | null; items: NewItem[]; edits: Edit[];
}
export interface NewItem { material: string; hsn: string | null; quantity: number; unit: string; quantityKg: number | null }
export interface SavedInvoice { id: string; scanId: string; items: (NewItem & { line: number })[]; [column: string]: unknown }

const COLUMNS = `i.id, i.scan_id AS "scanId", i.supplier, i.supplier_gstin AS "supplierGstin", i.buyer_gstin AS "buyerGstin",
  c.name AS "company", i.invoice_no AS "invoiceNo", i.invoice_date AS "invoiceDate", i.po_no AS "poNo", i.po_matched AS "poMatched",
  i.vehicle_no AS "vehicleNo", i.eway_bill_no AS "ewayBillNo", i.edits, i.created_at AS "createdAt",
  (SELECT json_agg(json_build_object('line', t.line_no, 'material', t.material, 'hsn', t.hsn, 'quantity', t.quantity, 'unit', t.unit,
     'quantityKg', t.quantity_kg) ORDER BY t.line_no) FROM invoice_items t WHERE t.invoice_id = i.id) AS "items"`;

export async function insertInvoice(v: NewInvoice): Promise<string> {
  return transaction(async (db) => {
    const { rows } = await db.query(
      `INSERT INTO invoices (scan_id, supplier, supplier_gstin, buyer_gstin, invoice_no, invoice_date, po_no, po_matched, vehicle_no, eway_bill_no, edits)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [v.scanId, v.supplier, v.supplierGstin, v.buyerGstin, v.invoiceNo, v.invoiceDate, v.poNo, v.poMatched, v.vehicleNo, v.ewayBillNo, JSON.stringify(v.edits)]);
    const id: string = rows[0].id;
    for (const [n, i] of v.items.entries())
      await db.query("INSERT INTO invoice_items (invoice_id, line_no, material, hsn, quantity, unit, quantity_kg) VALUES ($1,$2,$3,$4,$5,$6,$7)",
        [id, n + 1, i.material, i.hsn, i.quantity, i.unit, i.quantityKg]);
    return id;
  });
}

export async function listInvoices(): Promise<SavedInvoice[]> {
  return (await pool.query(`SELECT ${COLUMNS} FROM invoices i JOIN companies c ON c.gstin = i.buyer_gstin ORDER BY i.created_at DESC LIMIT 100`)).rows;
}

export async function findInvoice(id: string): Promise<SavedInvoice | undefined> {
  return (await pool.query(`SELECT ${COLUMNS} FROM invoices i JOIN companies c ON c.gstin = i.buyer_gstin WHERE i.id = $1`, [id])).rows[0];
}
