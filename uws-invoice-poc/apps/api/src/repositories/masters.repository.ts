import type { Company, PurchaseOrder } from "@uws/domain";
import { pool } from "../db";

export async function listCompanies(): Promise<Company[]> {
  return (await pool.query("SELECT gstin, name FROM companies ORDER BY name")).rows;
}

export async function findPurchaseOrders(poNos: string[]): Promise<PurchaseOrder[]> {
  const { rows } = await pool.query(
    `SELECT p.po_no AS "poNo", p.company_gstin AS "companyGstin", p.supplier,
       ARRAY(SELECT i.material FROM purchase_order_items i WHERE i.po_no = p.po_no ORDER BY i.line_no) AS "materials"
     FROM purchase_orders p WHERE p.po_no = ANY($1)`, [poNos]);
  return rows;
}
