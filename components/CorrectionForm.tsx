"use client";

import { useEffect, useId, useRef, useState } from "react";
import { FIELD_LABEL, REASON_MAX, validateCorrection } from "@/lib/corrections";
import type { CorrectionField, CorrectionValue } from "@/lib/types";
import { btn, btnPlain, inputCls } from "./ui";

interface Props {
  /** What this line can be corrected on. */
  fields: CorrectionField[];
  /** Current value per field, shown as the starting text. */
  current: Partial<Record<CorrectionField, string>>;
  onSubmit: (field: CorrectionField, value: CorrectionValue, reason: string) => void;
  onCancel: () => void;
}

/** Inline form: pick what to correct, give the new value and a reason. Labelled fields, errors in text, Esc cancels. */
export function CorrectionForm({ fields, current, onSubmit, onCancel }: Props) {
  const uid = useId();
  const [field, setField] = useState<CorrectionField>(fields[0]);
  const [value, setValue] = useState(current[fields[0]] ?? "");
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<{ field: "value" | "reason"; message: string } | null>(null);
  const first = useRef<HTMLSelectElement>(null);
  useEffect(() => first.current?.focus(), []);

  const adjustment = field === "adjustment";
  const hint =
    field === "amount" ? "A number, for example 1559.01" : field === "date" ? "YYYY-MM-DD or M/D/YYYY" : field === "store" ? "Digits only" : "";

  return (
    <form
      className="flex flex-col gap-2 border-t-2 border-black bg-white p-3"
      aria-label="Correct this line"
      noValidate
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onCancel();
        }
      }}
      onSubmit={(e) => {
        e.preventDefault();
        const v = validateCorrection(field, value, reason);
        if (!v.ok) return setErr({ field: v.field, message: v.message });
        onSubmit(field, v.value, reason.trim());
      }}
    >
      <div>
        <label htmlFor={`${uid}-field`} className="block text-base font-bold">
          What to correct
        </label>
        <select
          id={`${uid}-field`}
          ref={first}
          className={`${inputCls} mt-1`}
          value={field}
          onChange={(e) => {
            const f = e.target.value as CorrectionField;
            setField(f);
            setValue(current[f] ?? "");
            setErr(null);
          }}
        >
          {fields.map((f) => (
            <option key={f} value={f}>
              {FIELD_LABEL[f]}
            </option>
          ))}
        </select>
      </div>
      {!adjustment && (
        <div>
          <label htmlFor={`${uid}-value`} className="block text-base font-bold">
            Corrected value
          </label>
          <input
            id={`${uid}-value`}
            type="text"
            inputMode={field === "amount" ? "decimal" : undefined}
            className={`${inputCls} mt-1`}
            value={value}
            aria-invalid={err?.field === "value"}
            aria-describedby={`${uid}-value-help${err?.field === "value" ? ` ${uid}-err` : ""}`}
            onChange={(e) => setValue(e.target.value)}
          />
          <p id={`${uid}-value-help`} className="text-sm">
            {hint}
          </p>
        </div>
      )}
      <div>
        <label htmlFor={`${uid}-reason`} className="block text-base font-bold">
          Reason (required)
        </label>
        <textarea
          id={`${uid}-reason`}
          className={`${inputCls} mt-1`}
          rows={2}
          maxLength={REASON_MAX}
          value={reason}
          aria-invalid={err?.field === "reason"}
          aria-describedby={err?.field === "reason" ? `${uid}-err` : undefined}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>
      {err && (
        <p id={`${uid}-err`} role="alert" className="border-2 border-red-800 bg-red-50 p-2 text-base font-bold text-red-800">
          {err.message}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={btn}>
          {adjustment ? "Mark as known adjustment" : "Save correction"}
        </button>
        <button type="button" className={btnPlain} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
