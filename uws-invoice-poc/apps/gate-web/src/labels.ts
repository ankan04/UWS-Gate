import type { DetailGroup } from "@uws/domain";

export const DETAIL_GROUPS: Record<DetailGroup, string> = {
  supplier: "Supplier", buyer: "Billed and shipped to", invoice: "Invoice details", transport: "Transport", money: "Money", bank: "Bank", contact: "Contact and tax numbers", other: "Other details",
};
export const LABELS: Record<string, string> = {
  supplier: "Supplier", buyerGstin: "Company", invoiceNo: "Invoice number", invoiceDate: "Invoice date", poNo: "PO number",
  vehicleNo: "Vehicle number", material: "Material", quantity: "Quantity", unit: "Unit", ewayBillNo: "E-way bill number", supplierGstin: "Supplier GSTIN", hsn: "HSN",
};
