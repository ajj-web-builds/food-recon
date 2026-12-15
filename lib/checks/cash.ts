import type { Worksheet } from "../types";
import type { CheckResult } from "./types";
import { result } from "./util";

export function checkCash(ws: Worksheet): CheckResult[] {
  return ws.lines
    .filter((l) => l.kind === "food-cash")
    .map((l) => result(ws, "Cash", "None (no source document)", {
      status: "Needs review", code: "CASH_REVIEW", date: l.date, invoice: l.invoice, worksheetAmount: l.amount,
      reason: "Cash purchase -- no document to check, confirm receipt",
    }));
}
