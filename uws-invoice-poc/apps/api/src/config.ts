import path from "node:path";

export const config = {
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: process.env.DATABASE_URL ?? "postgres://uws:uws@localhost:5432/uws",
  ocrUrl: process.env.OCR_URL ?? "http://localhost:8000",
  photoDir: path.resolve(process.env.PHOTO_DIR ?? "./photos"),
  maxPhotoMb: 15,
  /** Item rows are not read or asked for unless this is on. */
  readItems: process.env.READ_ITEMS === "on",
  /** Addresses, transport, money, bank details, unknown labels and leftover text are dropped unless this is on. */
  readAllDetails: process.env.READ_ALL_DETAILS === "on",
};
