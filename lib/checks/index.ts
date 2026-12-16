// Pure checks engine: parsed data in, results out. Knows nothing about files, providers or the UI.
import type { SessionData } from "../types";
import { checkBeverage } from "./beverage";
import { checkCash } from "./cash";
import { checkCredits } from "./credit";
import { checkFood } from "./food";
import { checkTransfers } from "./transfers";
import { checkUnknown } from "./unknown";
import type { CheckOptions, CheckResult } from "./types";
import { assignKeys } from "./util";

export type { CheckOptions, CheckResult, CheckStatus, CheckType } from "./types";
export { linkCreditItems } from "./credit";
export { weeksOf } from "./beverage";
export { TOLERANCE, withinTolerance } from "./util";

const ORDER = { Flag: 0, "Needs review": 1, Matched: 2 } as const;

/** Run every check for every worksheet. Flags first, then Needs review, then Matched (stable within a group). */
export function runChecks(data: SessionData, opts: CheckOptions = {}): CheckResult[] {
  const results: CheckResult[] = [
    ...data.worksheets.flatMap((ws) => [
      ...checkFood(ws, data),
      ...checkCredits(ws, data, opts),
      ...checkBeverage(ws),
      ...checkCash(ws),
      ...checkUnknown(ws),
    ]),
    ...checkTransfers(data.worksheets),
  ];
  return assignKeys(results).sort((a, b) => ORDER[a.status] - ORDER[b.status]);
}
