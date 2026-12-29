export interface OcrLine { text: string; conf: number; x0: number; y0: number; x1: number; y1: number; /** Touches the edge of the photo, so part of it may be missing. */ cut?: boolean; /** Printed with a colon in front, so it is a value and never a label. */ value?: boolean }

/** Contents of a GST e-invoice QR. */
export interface EInvoiceQr {
  SellerGstin?: string; BuyerGstin?: string; DocNo?: string; DocDt?: string;
  TotInvVal?: number; MainHsnCode?: string; Irn?: string; ItemCnt?: number | string;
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
  /** Page it is on, from 1. Page 1 if left out. */
  page?: number;
}
export type Fields = Record<FieldKey, Field>;

export interface Company { gstin: string; name: string }
export interface PurchaseOrder { poNo: string; companyGstin: string; supplier: string; materials: string[] }

/** Units with a weight, then units that only count things. */
export const WEIGHT_UNITS: readonly string[] = ["KG", "MT", "QTL"];
export const UNIT_CODES = ["KG", "MT", "QTL", "NOS", "PCS", "ROLL", "BAG", "BOX"] as const;

export const ITEM_KEYS = ["material", "hsn", "quantity", "unit"] as const;
export type ItemKey = (typeof ITEM_KEYS)[number];
/** `line` is the row's place on the bill, from 1. */
export type Item = { line: number } & Record<ItemKey, Field>;
/** status is about the list being complete. Each cell has a status of its own. */
export interface ItemList { rows: Item[]; status: "ok" | "check"; note?: string }

export type DetailGroup = "supplier" | "buyer" | "invoice" | "transport" | "money" | "bank" | "contact" | "other";
/** Anything else printed on the bill, under its own label. */
export interface Detail extends Field { label: string; group: DetailGroup; page: number }
/** A whole bill except its items. `otherText` is what had no label. */
export interface Invoice { fields: Fields; details: Detail[]; otherText: string[] }
