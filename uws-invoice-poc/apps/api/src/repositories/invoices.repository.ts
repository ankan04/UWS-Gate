import type { Fields, OcrResult } from "@uws/domain";
import { pool } from "../db";

export interface Scan { id: string; photo: string; upright: string; ocr: OcrResult; fields: Fields }

export async function insertScan(s: Scan) {
  await pool.query("INSERT INTO scans (id, photo, upright, ocr, fields) VALUES ($1,$2,$3,$4,$5)",
    [s.id, s.photo, s.upright, JSON.stringify(s.ocr), JSON.stringify(s.fields)]);
}

export async function findScan(id: string): Promise<Scan | undefined> {
  return (await pool.query("SELECT id, photo, upright, ocr, fields FROM scans WHERE id = $1", [id])).rows[0];
}

export interface NewInvoice {
  scanId: string; supplier: string; supplierGstin: string | null; buyerGstin: string; invoiceNo: string; invoiceDate: string;
  poNo: string | null; poMatched: boolean; vehicleNo: string; ewayBillNo: string | null; material: string;
  quantity: number; unit: string; quantityKg: number; edits: { field: string; read: string; saved: string }[];
}

const COLUMNS = `i.id, i.scan_id AS "scanId", i.supplier, i.supplier_gstin AS "supplierGstin", i.buyer_gstin AS "buyerGstin",
  c.name AS "company", i.invoice_no AS "invoiceNo", i.invoice_date AS "invoiceDate", i.po_no AS "poNo", i.po_matched AS "poMatched",
  i.vehicle_no AS "vehicleNo", i.eway_bill_no AS "ewayBillNo", i.material, i.quantity, i.unit, i.quantity_kg AS "quantityKg",
  i.edits, i.created_at AS "createdAt"`;

export async function insertInvoice(v: NewInvoice): Promise<string> {
  const { rows } = await pool.query(
    `INSERT INTO invoices (scan_id, supplier, supplier_gstin, buyer_gstin, invoice_no, invoice_date, po_no, po_matched,
       vehicle_no, eway_bill_no, material, quantity, unit, quantity_kg, edits)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
    [v.scanId, v.supplier, v.supplierGstin, v.buyerGstin, v.invoiceNo, v.invoiceDate, v.poNo, v.poMatched,
      v.vehicleNo, v.ewayBillNo, v.material, v.quantity, v.unit, v.quantityKg, JSON.stringify(v.edits)]);
  return rows[0].id;
}

export async function listInvoices() {
  return (await pool.query(`SELECT ${COLUMNS} FROM invoices i JOIN companies c ON c.gstin = i.buyer_gstin ORDER BY i.created_at DESC LIMIT 100`)).rows;
}

export async function findInvoice(id: string) {
  return (await pool.query(`SELECT ${COLUMNS} FROM invoices i JOIN companies c ON c.gstin = i.buyer_gstin WHERE i.id = $1`, [id])).rows[0];
}
