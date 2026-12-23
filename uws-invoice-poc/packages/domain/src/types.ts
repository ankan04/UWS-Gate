export interface OcrLine { text: string; conf: number; x0: number; y0: number; x1: number; y1: number }

/** Contents of a GST e-invoice QR. */
export interface EInvoiceQr {
  SellerGstin?: string; BuyerGstin?: string; DocNo?: string; DocDt?: string;
  TotInvVal?: number; MainHsnCode?: string; Irn?: string;
}

export interface OcrResult {
  rotated: number; sharpness: number; width: number; height: number;
  passes: OcrLine[][]; qr: EInvoiceQr | null;
}

export const FIELD_KEYS = [
  "supplier", "supplierGstin", "buyerGstin", "invoiceNo", "invoiceDate",
  "poNo", "vehicleNo", "ewayBillNo", "material", "quantity", "unit",
] as const;
export type FieldKey = (typeof FIELD_KEYS)[number];

/** ok = trust it, check = the guard must look, missing = the guard must type it */
export type FieldStatus = "ok" | "check" | "missing";

export interface Field {
  value: string;
  status: FieldStatus;
  source: "ocr" | "qr" | "po-list" | "none";
  note?: string;
  /** Other values the OCR read, for one-tap correction. */
  alternatives: string[];
  /** Where it is on the upright photo, as fractions 0..1, so the screen can show that strip. */
  box?: { x: number; y: number; w: number; h: number };
}
export type Fields = Record<FieldKey, Field>;

export interface Company { gstin: string; name: string }
export interface PurchaseOrder { poNo: string; companyGstin: string; supplier: string; material: string }
