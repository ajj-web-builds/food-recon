import type { Worksheet, WorksheetLine } from "../types";
import { normalizeStore } from "../util";
import type { CheckResult } from "./types";
import { diff, inPeriod, money, result, withinTolerance } from "./util";

const T = "Transfers" as const;
const SRC = "Counterpart store worksheet";

interface TLine {
  ws: Worksheet;
  line: WorksheetLine;
  side: "sell" | "buy";
  /** Integer part of the counterpart value ("" when none). */
  counter: string;
  clean: boolean;
}

function toTLine(ws: Worksheet, line: WorksheetLine): TLine {
  const raw = line.invoice.trim();
  const m = /^\d+/.exec(raw);
  return {
    ws, line, side: line.kind === "transfer-sell" ? "sell" : "buy",
    counter: m ? normalizeStore(m[0]) : "", clean: /^\d+$/.test(raw),
  };
}

const absAmt = (t: TLine) => (t.line.amount === null ? null : Math.abs(t.line.amount));
const sameAmt = (a: TLine, b: TLine) => {
  const x = absAmt(a), y = absAmt(b);
  return x !== null && y !== null && withinTolerance(x, y);
};
const sameDate = (a: TLine, b: TLine) => a.line.date === b.line.date;
const wrongSign = (t: TLine) =>
  t.line.amount !== null && (t.side === "sell" ? t.line.amount > 0 : t.line.amount < 0);

export function checkTransfers(worksheets: Worksheet[]): CheckResult[] {
  const out: CheckResult[] = [];
  const all: TLine[] = worksheets.flatMap((ws) =>
    ws.lines.filter((l) => l.kind === "transfer-sell" || l.kind === "transfer-buy").map((l) => toTLine(ws, l)));

  // Bad store values are flagged on their own line; pairing still uses the integer part.
  for (const t of all) {
    if (!t.clean) {
      out.push(result(t.ws, T, "Worksheet only", {
        status: "Flag", code: "TRANSFER_BAD_STORE_VALUE", invoice: t.line.invoice, date: t.line.date,
        worksheetAmount: t.line.amount,
        reason: t.counter
          ? `Counterpart store "${t.line.invoice}" is not a clean store number; using ${t.counter} to find the other side.`
          : `Counterpart store "${t.line.invoice}" is not a store number, so the other side cannot be found.`,
      }));
    }
  }

  const self = all.filter((t) => t.counter === t.ws.store);
  for (const t of self) {
    out.push(result(t.ws, T, "Worksheet only", {
      status: "Flag", code: "TRANSFER_SELF", invoice: t.line.invoice, date: t.line.date, worksheetAmount: t.line.amount,
      reason: `Transfer is to the same store (${t.ws.store}).`,
    }));
  }

  const used = new Set<TLine>(self);
  const pending = all.filter((t) => !used.has(t) && t.counter);
  const passes: { match: (s: TLine, b: TLine) => boolean; code: string }[] = [
    { match: (s, b) => sameDate(s, b) && sameAmt(s, b), code: "PAIR" },
    { match: (s, b) => sameAmt(s, b), code: "TRANSFER_DATE_DIFFERS" },
    { match: (s, b) => sameDate(s, b), code: "TRANSFER_AMOUNT_DIFFERS" },
  ];
  for (const pass of passes) {
    for (const s of pending.filter((t) => t.side === "sell" && !used.has(t))) {
      const b = pending.find((t) =>
        t.side === "buy" && !used.has(t) && t.ws.store === s.counter && t.counter === s.ws.store && pass.match(s, t));
      if (!b) continue;
      used.add(s);
      used.add(b);
      out.push(pairResult(s, b, pass.code));
    }
  }

  for (const t of pending.filter((x) => !used.has(x))) out.push(unpaired(t, worksheets));
  return out;
}

function pairResult(s: TLine, b: TLine, passCode: string): CheckResult {
  const sa = s.line.amount, ba = b.line.amount;
  const details = [
    `Sell, store ${s.ws.store}: ${s.line.date ?? "no date"}, ${money(sa)}`,
    `Buy, store ${b.ws.store}: ${b.line.date ?? "no date"}, ${money(ba)}`,
  ];
  // Each pair is reported once, under the lower-numbered store (stable regardless of Sell/Buy side).
  const sellOwns = s.ws.store.localeCompare(b.ws.store, undefined, { numeric: true }) <= 0;
  const own = sellOwns ? s : b;
  const other = sellOwns ? b : s;
  const base = {
    invoice: other.ws.store, date: own.line.date, worksheetAmount: own.line.amount, sourceAmount: other.line.amount, details,
  };
  const signs = [
    wrongSign(s) && `the Sell at store ${s.ws.store} is ${money(sa)} (a Sell should be negative)`,
    wrongSign(b) && `the Buy at store ${b.ws.store} is ${money(ba)} (a Buy should be positive)`,
  ].filter(Boolean);
  if (signs.length) {
    return result(own.ws, T, SRC, {
      ...base, status: "Flag", code: "TRANSFER_WRONG_SIGN", difference: null,
      reason: `Wrong sign: ${signs.join("; ")}.`,
    });
  }
  if (passCode === "PAIR") {
    return result(own.ws, T, SRC, {
      ...base, status: "Matched", code: "MATCHED", difference: 0,
      reason: `Sell at store ${s.ws.store} matches the Buy at store ${b.ws.store}.`,
    });
  }
  if (passCode === "TRANSFER_DATE_DIFFERS") {
    return result(own.ws, T, SRC, {
      ...base, status: "Flag", code: passCode, difference: 0,
      reason: `Amounts match but the dates differ: ${s.line.date ?? "no date"} (store ${s.ws.store}) vs ${b.line.date ?? "no date"} (store ${b.ws.store}).`,
    });
  }
  // Equal-and-opposite: a Sell plus its Buy should net to zero; the net is the difference.
  const net = sa !== null && ba !== null ? diff(sa + ba, 0) : null;
  return result(own.ws, T, SRC, {
    ...base, status: "Flag", code: passCode, difference: net,
    reason: `Same date but amounts differ: ${money(sa)} vs ${money(ba)} (difference ${money(net)}).`,
  });
}

function unpaired(t: TLine, worksheets: Worksheet[]): CheckResult {
  const common = { invoice: t.counter, date: t.line.date, worksheetAmount: t.line.amount };
  const others = worksheets.filter((w) => w.store === t.counter);
  if (others.length === 0) {
    return result(t.ws, T, "None (counterpart not loaded)", {
      ...common, status: "Needs review", code: "TRANSFER_COUNTERPART_NOT_UPLOADED",
      reason: `Upload store ${t.counter} to verify.`,
    });
  }
  if (!others.some((w) => inPeriod(w, t.line.date))) {
    return result(t.ws, T, SRC, {
      ...common, status: "Needs review", code: "TRANSFER_COUNTERPART_PERIOD",
      reason: `Store ${t.counter}'s worksheet does not cover ${t.line.date ?? "this date"}. Check it by hand.`,
    });
  }
  const want = t.side === "sell" ? "Buy" : "Sell";
  return result(t.ws, T, SRC, {
    ...common, status: "Flag", code: "TRANSFER_NO_MIRROR",
    reason: `Store ${t.counter} has no matching ${want} for this ${t.side === "sell" ? "Sell" : "Buy"}.`,
  });
}
