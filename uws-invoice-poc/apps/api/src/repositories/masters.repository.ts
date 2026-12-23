import type { Company, PurchaseOrder } from "@uws/domain";
import { pool } from "../db";

export async function listCompanies(): Promise<Company[]> {
  return (await pool.query("SELECT gstin, name FROM companies ORDER BY name")).rows;
}

export async function findPurchaseOrders(poNos: string[]): Promise<PurchaseOrder[]> {
  const { rows } = await pool.query(
    `SELECT po_no AS "poNo", company_gstin AS "companyGstin", supplier, material FROM purchase_orders WHERE po_no = ANY($1)`, [poNos]);
  return rows;
}
