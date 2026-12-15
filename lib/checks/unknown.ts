import type { Worksheet } from "../types";
import type { CheckResult } from "./types";
import { result } from "./util";

/** Every worksheet line the parser could not classify becomes a Needs review result, so it cannot escape review. */
export function checkUnknown(ws: Worksheet): CheckResult[] {
  return ws.lines
    .filter((l) => l.kind === "unknown")
    .map((l) =>
      result(ws, "Worksheet lines", "None (worksheet line not recognised)", {
        status: "Needs review",
        code: "UNKNOWN_LINE_TYPE",
        date: l.date,
        invoice: l.invoice,
        worksheetAmount: l.amount,
        reason: "Needs review: unknown line type",
        details: [`Worksheet row ${l.row}: "${l.description}"`, ...l.issues],
        suggestion: "Check what this line is and whether it belongs on the worksheet.",
      }),
    );
}
