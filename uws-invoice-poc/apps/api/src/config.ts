import path from "node:path";

export const config = {
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: process.env.DATABASE_URL ?? "postgres://uws:uws@localhost:5432/uws",
  ocrUrl: process.env.OCR_URL ?? "http://localhost:8000",
  photoDir: path.resolve(process.env.PHOTO_DIR ?? "./photos"),
  maxPhotoMb: 15,
};
