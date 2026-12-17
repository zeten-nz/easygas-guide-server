import { z } from 'zod';
import { LIMIT_MODES, MEASUREMENT_KINDS } from './measurement-rules';

const decimalSchema = z
  .number()
  .finite()
  .min(-999_999_999)
  .max(999_999_999);

export const measurementDefSchema = z
  .object({
    name: z.string().trim().min(2, "O'lchov nomi kamida 2 ta belgi").max(150),
    kind: z.enum(MEASUREMENT_KINDS).optional().default('NUMBER'),
    // Required for NUMBER only (checked below); other kinds have no unit.
    unit: z.string().trim().max(30).optional().default(''),
    minValue: decimalSchema.nullable().optional(),
    maxValue: decimalSchema.nullable().optional(),
    expectedValue: decimalSchema.nullable().optional(),
    options: z.array(z.string().trim().min(1).max(100)).max(20).nullable().optional(),
    expectedText: z.string().trim().max(100).nullable().optional(),
    limitMode: z.enum(LIMIT_MODES).optional().default('HARD'),
    required: z.boolean().optional().default(true),
  })
  .superRefine((m, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
    if (m.kind === 'NUMBER') {
      if (!m.unit) issue('unit', "O'lchov birligi kiritilishi shart");
      if (m.minValue != null && m.maxValue != null && m.minValue > m.maxValue) {
        issue('minValue', "Minimal qiymat maksimaldan katta bo'lishi mumkin emas");
      }
    }
    if (m.kind === 'BOOLEAN' && m.expectedValue != null && m.expectedValue !== 0 && m.expectedValue !== 1) {
      issue('expectedValue', "Ha/Yo'q uchun kutilgan javob 1 (Ha) yoki 0 (Yo'q) bo'lishi kerak");
    }
    if (m.kind === 'SELECT') {
      const opts = m.options ?? [];
      if (opts.length < 2) issue('options', "Tanlov uchun kamida 2 ta variant kiriting");
      if (new Set(opts).size !== opts.length) issue('options', 'Variantlar takrorlanmasligi kerak');
      if (m.expectedText && !opts.includes(m.expectedText)) {
        issue('expectedText', "Kutilgan javob variantlar ro'yxatida bo'lishi kerak");
      }
    }
  })
  // Fields that do not apply to the kind are dropped, so stored rows stay clean.
  .transform((m) => ({
    ...m,
    unit: m.kind === 'NUMBER' ? m.unit : '',
    minValue: m.kind === 'NUMBER' ? m.minValue ?? null : null,
    maxValue: m.kind === 'NUMBER' ? m.maxValue ?? null : null,
    expectedValue: m.kind === 'NUMBER' || m.kind === 'BOOLEAN' ? m.expectedValue ?? null : null,
    options: m.kind === 'SELECT' ? m.options ?? [] : null,
    expectedText: m.kind === 'SELECT' ? m.expectedText || null : null,
    // TEXT answers are never out of range, so a limit mode is meaningless.
    limitMode: m.kind === 'TEXT' ? ('HARD' as const) : m.limitMode,
  }));

export const photoSlotSchema = z.object({
  code: z.string().trim().min(1, 'Foto kodi kiritilishi shart').max(20),
  label: z.string().trim().min(2, 'Foto nomi kamida 2 ta belgi').max(150),
});

export const createTemplateSchema = z.object({
  name: z.string().trim().min(3, 'Shablon nomi kamida 3 ta belgi').max(150),
  description: z.string().trim().max(500).nullable().optional(),
});

export const stepSchema = z.object({
  name: z.string().trim().min(3, 'Bosqich nomi kamida 3 ta belgi').max(200),
  description: z.string().trim().max(1000).nullable().optional(),
  requirements: z.string().trim().max(1000).nullable().optional(),
  isStop: z.boolean().optional().default(false),
  riskWeight: z.number().int().min(0).max(100).optional().default(0),
  requiredPhotos: z.number().int().min(0).max(20).optional().default(0),
  measurements: z.array(measurementDefSchema).max(20).optional().default([]),
  // Named photos. When present they ARE the requirement: requiredPhotos is
  // derived from their count by the service.
  photoSlots: z
    .array(photoSlotSchema)
    .max(20)
    .optional()
    .default([])
    .refine((s) => new Set(s.map((x) => x.code.toUpperCase())).size === s.length, {
      message: 'Foto kodlari takrorlanmasligi kerak',
    }),
});

export const moveStepSchema = z.object({
  direction: z.enum(['up', 'down']),
});

export const templateIdParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
});

export const versionParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
  versionId: z.coerce.number().int().positive(),
});

export const stepParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
  versionId: z.coerce.number().int().positive(),
  stepId: z.coerce.number().int().positive(),
});

export type CreateTemplateInput = z.infer<typeof createTemplateSchema>;
export type StepInput = z.infer<typeof stepSchema>;
export type MeasurementDefInput = z.infer<typeof measurementDefSchema>;
export type PhotoSlotInput = z.infer<typeof photoSlotSchema>;
