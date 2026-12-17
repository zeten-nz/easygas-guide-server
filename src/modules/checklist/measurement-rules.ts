/**
 * Single source of truth for judging a measurement answer against its
 * template definition. Used by step completion (execution.service) AND the
 * §22 completion gate re-verification (jobs/completion.service) so the two can
 * never disagree about what "in range" means.
 */

export const MEASUREMENT_KINDS = ['NUMBER', 'BOOLEAN', 'SELECT', 'TEXT'] as const;
export type MeasurementKind = (typeof MEASUREMENT_KINDS)[number];

export const LIMIT_MODES = ['HARD', 'NOTE'] as const;
export type LimitMode = (typeof LIMIT_MODES)[number];

/** The DB row shape of checklist_step_measurements that the rules need. */
export interface MeasurementDefRow {
  name: string;
  unit: string;
  kind?: string | null;
  min_value?: unknown;
  max_value?: unknown;
  expected_value?: unknown;
  expected_text?: string | null;
  options?: unknown;
  limit_mode?: string | null;
}

export interface MeasurementAnswer {
  value: number | null;
  valueText: string | null;
}

export type Evaluation =
  | { ok: false; message: string } // malformed for this kind (wrong type, unknown option, empty)
  | { ok: true; withinRange: boolean; rangeMessage: string | null };

/** Decimal-safe comparisons: integer thousandths, never raw floats. */
export function toThousandths(v: number): number {
  return Math.round(v * 1000);
}

export function kindOf(def: MeasurementDefRow): MeasurementKind {
  return (MEASUREMENT_KINDS as readonly string[]).includes(def.kind ?? '') ? (def.kind as MeasurementKind) : 'NUMBER';
}

export function limitModeOf(def: MeasurementDefRow): LimitMode {
  return def.limit_mode === 'NOTE' ? 'NOTE' : 'HARD';
}

/** `options` arrives parsed (mysql2 JSON) or as a string (other drivers / older rows). */
export function optionsOf(def: MeasurementDefRow): string[] {
  const raw = typeof def.options === 'string' ? safeParse(def.options) : def.options;
  return Array.isArray(raw) ? raw.filter((o): o is string => typeof o === 'string') : [];
}

function safeParse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

const num = (v: unknown): number | null => (v == null ? null : Number(v));

export function evaluateMeasurement(def: MeasurementDefRow, answer: MeasurementAnswer): Evaluation {
  const kind = kindOf(def);

  if (kind === 'TEXT') {
    if (!answer.valueText || !answer.valueText.trim()) {
      return { ok: false, message: `"${def.name}" maydoni to'ldirilishi shart` };
    }
    return { ok: true, withinRange: true, rangeMessage: null };
  }

  if (kind === 'SELECT') {
    const options = optionsOf(def);
    if (!answer.valueText || !options.includes(answer.valueText)) {
      return { ok: false, message: `"${def.name}" uchun ro'yxatdagi variantlardan birini tanlang` };
    }
    const expected = def.expected_text ?? null;
    const withinRange = expected === null || answer.valueText === expected;
    return { ok: true, withinRange, rangeMessage: withinRange ? null : `"${def.name}": "${expected}" bo'lishi kerak` };
  }

  if (kind === 'BOOLEAN') {
    if (answer.value !== 0 && answer.value !== 1) {
      return { ok: false, message: `"${def.name}" uchun "Ha" yoki "Yo'q" ni tanlang` };
    }
    const expected = num(def.expected_value);
    const withinRange = expected === null || answer.value === expected;
    return {
      ok: true,
      withinRange,
      rangeMessage: withinRange ? null : `"${def.name}": "${expected === 1 ? 'Ha' : "Yo'q"}" bo'lishi kerak`,
    };
  }

  // NUMBER
  if (answer.value === null || !Number.isFinite(answer.value)) {
    return { ok: false, message: `"${def.name}" o'lchovi kiritilishi shart` };
  }
  const v = toThousandths(answer.value);
  const minRaw = num(def.min_value);
  const maxRaw = num(def.max_value);
  const min = minRaw !== null ? toThousandths(minRaw) : null;
  const max = maxRaw !== null ? toThousandths(maxRaw) : null;
  const withinRange = (min === null || v >= min) && (max === null || v <= max);
  if (withinRange) return { ok: true, withinRange, rangeMessage: null };
  const range = [minRaw !== null ? `min ${minRaw}` : null, maxRaw !== null ? `max ${maxRaw}` : null]
    .filter(Boolean)
    .join(', ');
  return { ok: true, withinRange, rangeMessage: `"${def.name}" qiymati chegaradan tashqarida (${range} ${def.unit})` };
}
