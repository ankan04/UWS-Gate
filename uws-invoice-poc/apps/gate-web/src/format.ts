export const day = (d: string) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
export const dayTime = (d: string) => new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
export const kg = (n: number) => `${n.toLocaleString("en-IN")} kg`;
/** Never shows an unknown weight as 0. */
export const weight = (v: { totalKg: number | null; weightPartial: boolean }) =>
  v.totalKg === null ? "Not known" : v.weightPartial ? `${kg(v.totalKg)}, partly known` : kg(v.totalKg);
export const items = (n: number) => `${n} ${n === 1 ? "item" : "items"}`;
export const fileSize = (bytes: number) => bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
