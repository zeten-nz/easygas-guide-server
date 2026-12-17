/**
 * Checklist template import CLI.
 *
 *   npm run template:import -- <definition.json>                                  (dry-run)
 *   npm run template:import -- <definition.json> --apply --confirm-db <DB_NAME> [--actor <id>]
 *
 * DRY-RUN by default: validates every step with the SAME schema the admin API
 * uses and prints the plan; nothing is written. --apply creates the template
 * through the regular template service (audited: TEMPLATE_CREATED, STEP_ADDED,
 * VERSION_PUBLISHED, attributed to an ADMIN), then publishes v1 when the
 * definition says `"publish": true`.
 *
 * Safety:
 *  - --confirm-db must equal the configured DB_NAME, so a write always names
 *    the database it touches (no accidental production writes).
 *  - INSERT-ONLY and idempotent: refuses when a template with the same name
 *    already exists; it never edits or deletes anything.
 *  - All steps are validated before the first write.
 */
import path from 'node:path';
import fs from 'node:fs';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(__dirname, '../.env'), quiet: true });

const META = { ip: null, userAgent: 'template-import-cli' };

function argValue(argv: string[], flag: string): string | undefined {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const file = argv.find((a, i) => !a.startsWith('--') && !['--confirm-db', '--actor'].includes(argv[i - 1] ?? ''));
  const apply = argv.includes('--apply');
  const confirmDb = argValue(argv, '--confirm-db');
  const actorArg = argValue(argv, '--actor');

  if (!file) {
    console.error('Usage: template-import <definition.json> [--apply --confirm-db <DB_NAME>] [--actor <id>]');
    process.exit(2);
  }
  const abs = path.resolve(process.cwd(), file);
  if (!fs.existsSync(abs)) {
    console.error(`Definition not found: ${abs}`);
    process.exit(2);
  }
  const dbName = process.env.DB_NAME ?? '';
  if (apply && confirmDb !== dbName) {
    console.error(`Refusing to write: --confirm-db must equal the configured DB_NAME ("${dbName}").`);
    process.exit(3);
  }

  const { createTemplateSchema, stepSchema } = await import('../src/modules/checklist/templates.validators');
  const raw = JSON.parse(fs.readFileSync(abs, 'utf8')) as { name: string; description?: string; publish?: boolean; steps: unknown[] };
  const header = createTemplateSchema.parse({ name: raw.name, description: raw.description ?? null });
  if (!Array.isArray(raw.steps) || raw.steps.length === 0) throw new Error('Definition has no steps');
  const steps = raw.steps.map((s, i) => {
    const r = stepSchema.safeParse(s);
    if (!r.success) {
      throw new Error(`Step ${i + 1} is invalid: ${r.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ')}`);
    }
    return r.data;
  });

  console.log(`Template: ${header.name}`);
  steps.forEach((s, i) => {
    const kinds = s.measurements.map((m) => `${m.kind}${m.limitMode === 'NOTE' ? '(izoh)' : ''}`).join(', ');
    const photos = s.photoSlots.map((p) => p.code).join(', ');
    console.log(`  ${String(i + 1).padStart(2)}. ${s.isStop ? '[STOP] ' : ''}${s.name} — ${kinds || "o'lchov yo'q"}${photos ? ` — foto: ${photos}` : ''}`);
  });

  const { db } = await import('../src/config/database');
  try {
    const existing = await db('checklist_templates').whereRaw('LOWER(name) = LOWER(?)', [header.name]).first();
    if (existing) {
      console.log(`\nA template named "${header.name}" already exists (id ${existing.id}) — nothing to do.`);
      return;
    }
    if (!apply) {
      console.log(`\nDRY-RUN: ${steps.length} steps valid. Re-run with --apply --confirm-db ${dbName || '<DB_NAME>'} to create it.`);
      return;
    }

    const { toAuthUser } = await import('../src/modules/users/user.mapper');
    const q = db('users').join('roles', 'roles.id', 'users.role_id').where('roles.code', 'ADMIN').where('users.status', 'ACTIVE');
    const row = await (actorArg ? q.where('users.id', Number(actorArg)) : q.orderBy('users.id')).select('users.*', 'roles.code as role_code').first();
    if (!row) throw new Error(actorArg ? `User ${actorArg} is not an active ADMIN` : 'No active ADMIN user to attribute the import to; pass --actor <id>');
    const actor = toAuthUser(row);

    const svc = await import('../src/modules/checklist/templates.service');
    const tpl = await svc.createTemplate(actor, header, META);
    const versionId = tpl.versions[0].id;
    for (const s of steps) await svc.addStep(actor, tpl.id, versionId, s, META);
    if (raw.publish) await svc.publishVersion(actor, tpl.id, versionId, META);
    console.log(`\nCreated template id ${tpl.id}, version id ${versionId} (${steps.length} steps)${raw.publish ? ', PUBLISHED' : ', left as DRAFT'}.`);
  } finally {
    await db.destroy();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
