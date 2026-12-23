import type { ReactNode } from "react";

export function Alert({ tone = "error", children }: { tone?: "error" | "notice" | "success"; children: ReactNode }) {
  return <div className={`alert ${tone}`} role={tone === "error" ? "alert" : "status"}>{children}</div>;
}
