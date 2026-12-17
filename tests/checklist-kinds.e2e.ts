/**
 * EASY GAS — checklist field kinds + named photo slots end-to-end tests.
 *
 * Covers the universal GBU template needs: BOOLEAN / SELECT / TEXT answers,
 * HARD vs NOTE limit modes (a NOTE deviation needs a step note and raises a
 * MEASUREMENT_OUT_OF_RANGE risk), named photo slots, version copy, and the
 * §22 completion-gate re-verification of all of it.
 *
 *   npm run test:checklist-kinds
 *
 * Fixtures: users +99899000741x, "TEST CK ..." names, TCK* plates.
 * Cleaned up (DB + storage files) before and after the run.
 */
import { assertTestDatabase } from './helpers/test-env'; // MUST be first: NODE_ENV=test + *_test DB
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import bcrypt from 'bcrypt';
import { db } from '../src/config/database';
import { createApp } from '../src/app';
import { csrfTokenFor } from '../src/middleware/csrf.middleware';
import { setSmsProviderForTesting } from '../src/sms';
import { evaluateMeasurement } from '../src/modules/checklist/measurement-rules';

const USERS = {
  admin: '+998990007411',
  usta: '+998990007412',
  master: '+998990007413',
};
const PASSWORD = 'Sinov-parol-123';

// Real 1x1 transparent PNG.
const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

let baseUrl = '';

interface HttpResult {
  status: number;
  body: any;
  setCookies: string[];
}

async function http(method: string, pathname: string, opts: { body?: unknown; cookie?: string } = {}): Promise<HttpResult> {
  const res = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(opts.cookie ? { cookie: opts.cookie, 'x-csrf-token': csrfTokenFor(opts.cookie.split('=')[1] ?? '') } : {}),
    },
    ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
  });
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: res.status, body, setCookies: res.headers.getSetCookie() };
}

async function upload(pathname: string, cookie: string, fields: Record<string, string> = {}): Promise<HttpResult> {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append('photo', new Blob([new Uint8Array(PNG_BYTES)], { type: 'image/png' }), 'shot.png');
  const res = await fetch(`${baseUrl}${pathname}`, {
    method: 'POST',
    headers: { cookie, 'x-csrf-token': csrfTokenFor(cookie.split('=')[1] ?? '') },
    body: form,
  });
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: res.status, body, setCookies: [] };
}

async function login(phone: string): Promise<string> {
  const res = await http('POST', '/api/v1/auth/login', { body: { phone, password: PASSWORD, rememberMe: false } });
  assert.equal(res.status, 200, `login failed for ${phone}`);
  const raw = res.setCookies.find((c) => c.startsWith('eg_session='));
  assert.ok(raw);
  return raw.split(';')[0];
}

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL  ${name}`);
    console.error(`        ${err instanceof Error ? err.message : String(err)}`);
  }
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

async function cleanup(): Promise<void> {
  const jobIds = (
    await db('jobs')
      .join('vehicles', 'vehicles.id', 'jobs.vehicle_id')
      .where('vehicles.plate_number', 'like', 'TCK%')
      .select('jobs.id')
  ).map((j: { id: number }) => j.id);
  if (jobIds.length > 0) {
    const photoIds = (await db('job_photos').whereIn('job_id', jobIds).select('id')).map((p: { id: number }) => p.id);
    if (photoIds.length > 0) {
      await db('audit_logs').where('entity_type', 'job_photo').whereIn('entity_id', photoIds.map(String)).del();
    }
    await db('job_photos').whereIn('job_id', jobIds).del();
    for (const jobId of jobIds) {
      await fs.rm(path.resolve('./uploads/photos', String(jobId)), { recursive: true, force: true });
    }
    const riskIds = (await db('risk_events').whereIn('job_id', jobIds).select('id')).map((r: { id: number }) => r.id);
    if (riskIds.length > 0) {
      await db('audit_logs').where('entity_type', 'risk_event').whereIn('entity_id', riskIds.map(String)).del();
    }
    await db('risk_events').whereIn('job_id', jobIds).del();
    const approvalIds = (await db('stop_approvals').whereIn('job_id', jobIds).select('id')).map((a: { id: number }) => a.id);
    if (approvalIds.length > 0) {
      await db('audit_logs').where('entity_type', 'stop_approval').whereIn('entity_id', approvalIds.map(String)).del();
    }
    await db('stop_approvals').whereIn('job_id', jobIds).del();
    const checklistIds = (await db('job_checklists').whereIn('job_id', jobIds).select('id')).map((c: { id: number }) => c.id);
    if (checklistIds.length > 0) {
      const jobStepIds = (await db('job_steps').whereIn('job_checklist_id', checklistIds).select('id')).map(
        (s: { id: number }) => s.id,
      );
      if (jobStepIds.length > 0) {
        await db('step_measurements').whereIn('job_step_id', jobStepIds).del();
        await db('audit_logs').where('entity_type', 'job_step').whereIn('entity_id', jobStepIds.map(String)).del();
        await db('job_steps').whereIn('id', jobStepIds).del();
      }
      await db('job_checklists').whereIn('id', checklistIds).del();
    }
    await db('audit_logs').where('entity_type', 'job').whereIn('entity_id', jobIds.map(String)).del();
    await db('completion_snapshots').whereIn('job_id', jobIds).del();
    await db('job_assignments').whereIn('job_id', jobIds).del();
    await db('jobs').whereIn('id', jobIds).del();
  }

  const templateIds = (await db('checklist_templates').where('name', 'like', 'TEST CK%').select('id')).map(
    (t: { id: number }) => t.id,
  );
  if (templateIds.length > 0) {
    const versionIds = (await db('checklist_template_versions').whereIn('template_id', templateIds).select('id')).map(
      (v: { id: number }) => v.id,
    );
    if (versionIds.length > 0) {
      // measurements + photo slots cascade with their step
      await db('checklist_steps').whereIn('version_id', versionIds).del();
      await db('audit_logs')
        .where('entity_type', 'checklist_template_version')
        .whereIn('entity_id', versionIds.map(String))
        .del();
      await db('checklist_template_versions').whereIn('id', versionIds).del();
    }
    await db('audit_logs').where('entity_type', 'checklist_template').whereIn('entity_id', templateIds.map(String)).del();
    await db('checklist_templates').whereIn('id', templateIds).del();
  }

  const customerIds = (await db('customers').where('name', 'like', 'TEST CK%').select('id')).map((c: { id: number }) => c.id);
  await db('vehicles').where('plate_number', 'like', 'TCK%').del();
  if (customerIds.length > 0) {
    await db('audit_logs').where('entity_type', 'customer').whereIn('entity_id', customerIds.map(String)).del();
    await db('customers').whereIn('id', customerIds).del();
  }

  const userIds = (await db('users').whereIn('phone', Object.values(USERS)).select('id')).map((u: { id: number }) => u.id);
  if (userIds.length > 0) {
    await db('audit_logs').whereIn('user_id', userIds).del();
    await db('sessions').whereIn('user_id', userIds).del();
  }
  await db('users').whereIn('phone', Object.values(USERS)).del();
  await db('branches').where('name', 'like', 'TEST CK%').del();
}

async function createFixtures(): Promise<{ ids: Record<string, number> }> {
  const roles = await db('roles').select('id', 'code');
  const roleId = (code: string) => roles.find((r: { code: string }) => r.code === code)?.id;
  const [branch] = await db('branches').insert({ name: 'TEST CK Branch', region: 'Toshkent shahri', status: 'ACTIVE' });

  const base = { password_hash: await bcrypt.hash(PASSWORD, 10), region: 'Toshkent shahri', status: 'ACTIVE' };
  const insert = async (row: Record<string, unknown>) => (await db('users').insert(row))[0] as number;
  const ids: Record<string, number> = {};
  ids.admin = await insert({ ...base, first_name: 'Ck', last_name: 'Admin', phone: USERS.admin, branch_id: null, role_id: roleId('ADMIN') });
  ids.usta = await insert({ ...base, first_name: 'Ck', last_name: 'Usta', phone: USERS.usta, branch_id: branch, role_id: roleId('USTA') });
  ids.master = await insert({ ...base, first_name: 'Ck', last_name: 'Master', phone: USERS.master, branch_id: branch, role_id: roleId('MASTER') });
  return { ids };
}

// ---------------------------------------------------------------------------
// Scenarios
// ---------------------------------------------------------------------------

async function run(): Promise<void> {
  setSmsProviderForTesting({ name: 'test-capture', send: async () => ({ providerMessageId: null, outcome: 'ACCEPTED' as const }) });
  await assertTestDatabase(db);
  await cleanup();
  const fx = await createFixtures();

  const app = createApp();
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  baseUrl = `http://127.0.0.1:${address.port}`;
  console.log(`\nRunning checklist field-kinds E2E against ${baseUrl}\n`);

  const adminCookie = await login(USERS.admin);
  const ustaCookie = await login(USERS.usta);
  const masterCookie = await login(USERS.master);

  const tplBase = '/api/v1/checklist-templates';
  let templateId = 0;
  let versionId = 0;

  // ---------------- PURE RULES ----------------

  await test('rules: each kind judges answers correctly', async () => {
    const bool = { name: 'Lyuft', unit: '', kind: 'BOOLEAN', expected_value: '0.000' };
    assert.deepEqual(evaluateMeasurement(bool, { value: 0, valueText: null }), { ok: true, withinRange: true, rangeMessage: null });
    const boolBad = evaluateMeasurement(bool, { value: 1, valueText: null });
    assert.ok(boolBad.ok && !boolBad.withinRange);
    assert.equal(evaluateMeasurement(bool, { value: 2, valueText: null }).ok, false);

    const sel = { name: 'Kontur', unit: '', kind: 'SELECT', options: ['Asosiy', 'Pechka'], expected_text: 'Asosiy' };
    assert.ok((evaluateMeasurement(sel, { value: null, valueText: 'Asosiy' }) as any).withinRange);
    assert.equal((evaluateMeasurement(sel, { value: null, valueText: 'Pechka' }) as any).withinRange, false);
    assert.equal(evaluateMeasurement(sel, { value: null, valueText: 'Boshqa' }).ok, false);
    // options stored as a JSON string by some drivers
    assert.ok((evaluateMeasurement({ ...sel, options: '["Asosiy","Pechka"]' }, { value: null, valueText: 'Asosiy' }) as any).withinRange);

    const txt = { name: 'Xato kodlari', unit: '', kind: 'TEXT' };
    assert.ok((evaluateMeasurement(txt, { value: null, valueText: "yo'q" }) as any).withinRange);
    assert.equal(evaluateMeasurement(txt, { value: null, valueText: '   ' }).ok, false);

    // Legacy rows (no kind) behave exactly as NUMBER did.
    const legacy = { name: 'Bosim', unit: 'bar', min_value: '0.900', max_value: '1.400' };
    assert.ok((evaluateMeasurement(legacy, { value: 1.4, valueText: null }) as any).withinRange);
    const over = evaluateMeasurement(legacy, { value: 1.401, valueText: null });
    assert.ok(over.ok && !over.withinRange && over.rangeMessage === '"Bosim" qiymati chegaradan tashqarida (min 0.9, max 1.4 bar)');
  });

  // ---------------- TEMPLATE DEFINITION ----------------

  await test('admin defines a step with BOOLEAN / SELECT / TEXT / NOTE-mode NUMBER + photo slots', async () => {
    const t = await http('POST', tplBase, { cookie: adminCookie, body: { name: 'TEST CK GBU' } });
    assert.equal(t.status, 201, JSON.stringify(t.body));
    templateId = t.body.template.id;
    versionId = t.body.template.versions[0].id;

    const s1 = await http('POST', `${tplBase}/${templateId}/versions/${versionId}/steps`, {
      cookie: adminCookie,
      body: {
        name: 'Qabul va diagnostika',
        measurements: [
          { name: 'Kompressiya farqi', kind: 'NUMBER', unit: '%', minValue: 0, maxValue: 10, limitMode: 'NOTE' },
          { name: 'Mavjud xato kodlari', kind: 'TEXT', unit: 'ignored', minValue: 5 },
          { name: 'Lyuft bormi?', kind: 'BOOLEAN', expectedValue: 0 },
          { name: 'Tosol konturi', kind: 'SELECT', options: ['Asosiy', 'Pechka'], expectedText: 'Asosiy' },
        ],
        photoSlots: [
          { code: 'P01', label: 'Avto + davlat raqami' },
          { code: 'P02', label: 'Odometr' },
        ],
        requiredPhotos: 7, // ignored: named slots ARE the requirement
      },
    });
    assert.equal(s1.status, 201, JSON.stringify(s1.body));
    const step = s1.body.template.versions[0].steps[0];
    assert.equal(step.requiredPhotos, 2);
    assert.deepEqual(step.photoSlots.map((s: any) => [s.code, s.label]), [['P01', 'Avto + davlat raqami'], ['P02', 'Odometr']]);
    const byName = Object.fromEntries(step.measurements.map((m: any) => [m.name, m]));
    assert.equal(byName['Kompressiya farqi'].limitMode, 'NOTE');
    assert.equal(byName['Mavjud xato kodlari'].kind, 'TEXT');
    assert.equal(byName['Mavjud xato kodlari'].unit, '', 'irrelevant fields are dropped');
    assert.equal(byName['Mavjud xato kodlari'].minValue, null);
    assert.equal(byName['Lyuft bormi?'].expectedValue, 0);
    assert.deepEqual(byName['Tosol konturi'].options, ['Asosiy', 'Pechka']);
    assert.equal(byName['Tosol konturi'].expectedText, 'Asosiy');

    const s2 = await http('POST', `${tplBase}/${templateId}/versions/${versionId}/steps`, {
      cookie: adminCookie,
      body: { name: 'Yakuniy tekshiruv', measurements: [{ name: 'Bosim tushishi', unit: 'bar', minValue: 0, maxValue: 0 }] },
    });
    assert.equal(s2.status, 201);
  });

  await test('invalid kind definitions are rejected', async () => {
    const add = (m: unknown, extra: Record<string, unknown> = {}) =>
      http('POST', `${tplBase}/${templateId}/versions/${versionId}/steps`, {
        cookie: adminCookie,
        body: { name: 'Xato bosqich', measurements: [m], ...extra },
      });
    assert.equal((await add({ name: 'Tanlov', kind: 'SELECT', options: ['Faqat bitta'] })).status, 422);
    assert.equal((await add({ name: 'Tanlov', kind: 'SELECT', options: ['A', 'B'], expectedText: 'C' })).status, 422);
    assert.equal((await add({ name: 'Tanlov', kind: 'SELECT', options: ['A', 'A'] })).status, 422);
    assert.equal((await add({ name: 'Ha yoq', kind: 'BOOLEAN', expectedValue: 5 })).status, 422);
    assert.equal((await add({ name: 'Raqam', kind: 'NUMBER' })).status, 422, 'NUMBER still needs a unit');
    assert.equal((await add({ name: 'Raqam', kind: 'FILE', unit: 'x' })).status, 422);
    const dupSlots = await add({ name: 'Bosim', unit: 'bar' }, { photoSlots: [{ code: 'P1', label: 'Bir' }, { code: 'p1', label: 'Ikki' }] });
    assert.equal(dupSlots.status, 422);
  });

  await test('a new version copies kinds, options, limit modes and photo slots', async () => {
    assert.equal((await http('POST', `${tplBase}/${templateId}/versions/${versionId}/publish`, { cookie: adminCookie })).status, 200);
    const v2 = await http('POST', `${tplBase}/${templateId}/versions`, { cookie: adminCookie });
    assert.equal(v2.status, 201, JSON.stringify(v2.body));
    const [v1, draft] = v2.body.template.versions;
    const strip = (s: any) => ({
      ...s,
      id: 0,
      photoSlots: s.photoSlots.map((x: any) => ({ ...x, id: 0 })),
      measurements: s.measurements.map((m: any) => ({ ...m, id: 0 })),
    });
    assert.deepEqual(draft.steps.map(strip), v1.steps.map(strip));
    // Drop the draft again so jobs keep using v1.
    assert.equal(draft.status, 'DRAFT');
    await db('checklist_steps').where({ version_id: draft.id }).del();
    await db('checklist_template_versions').where({ id: draft.id }).del();
  });

  await test('the universal GBU definition (data/templates) loads through the admin API and publishes', async () => {
    const def = JSON.parse(await fs.readFile(path.resolve('./data/templates/gbu-universal-v1.json'), 'utf8'));
    const created = await http('POST', tplBase, { cookie: adminCookie, body: { name: 'TEST CK universal', description: def.description } });
    assert.equal(created.status, 201);
    const tid = created.body.template.id;
    const vid = created.body.template.versions[0].id;
    for (const step of def.steps) {
      const r = await http('POST', `${tplBase}/${tid}/versions/${vid}/steps`, { cookie: adminCookie, body: step });
      assert.equal(r.status, 201, `${step.name}: ${JSON.stringify(r.body)}`);
    }
    const pub = await http('POST', `${tplBase}/${tid}/versions/${vid}/publish`, { cookie: adminCookie });
    assert.equal(pub.status, 200, JSON.stringify(pub.body));
    const steps = pub.body.template.versions[0].steps;
    assert.equal(steps.length, 12);
    assert.deepEqual(steps.filter((x: any) => x.isStop).map((x: any) => x.sortOrder), [1, 4, 10, 12]);
    assert.ok(steps.every((x: any) => x.photoSlots.length <= 2), 'at most 2 named photos per step');
    assert.deepEqual(steps[0].photoSlots.map((p: any) => p.code), ['P01', 'P02']);
    const kinds = new Set(steps.flatMap((x: any) => x.measurements.map((m: any) => m.kind)));
    assert.deepEqual([...kinds].sort(), ['BOOLEAN', 'NUMBER', 'SELECT', 'TEXT']);
  });

  // ---------------- EXECUTION ----------------

  const c = await http('POST', '/api/v1/customers', { cookie: ustaCookie, body: { name: 'TEST CK Mijoz', phone: '99 000 74 11' } });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  const customerId = c.body.customer.id as number;
  const v = await http('POST', '/api/v1/vehicles', {
    cookie: ustaCookie,
    body: { customerId, plateNumber: 'TCK001AA', make: 'Chevrolet', model: 'Cobalt' },
  });
  assert.equal(v.status, 201);
  const j = await http('POST', '/api/v1/jobs', { cookie: ustaCookie, body: { customerId, vehicleId: v.body.vehicle.id } });
  assert.equal(j.status, 201);
  const jobId = j.body.job.id as number;
  assert.equal((await http('POST', `/api/v1/jobs/${jobId}/start`, { cookie: ustaCookie })).status, 200);
  const assigned = await http('POST', `/api/v1/jobs/${jobId}/checklist`, { cookie: ustaCookie, body: { templateId } });
  assert.equal(assigned.status, 201, JSON.stringify(assigned.body));

  const step1 = assigned.body.checklist.steps[0];
  const step2 = assigned.body.checklist.steps[1];
  const mId = (name: string) => step1.measurements.find((m: any) => m.name === name).id as number;
  const photos = `/api/v1/jobs/${jobId}/checklist/steps/${step1.id}/photos`;
  const complete = (stepId: number, body: unknown) =>
    http('POST', `/api/v1/jobs/${jobId}/checklist/steps/${stepId}/complete`, { cookie: ustaCookie, body });
  const goodAnswers = [
    { measurementId: mId('Kompressiya farqi'), value: 6 },
    { measurementId: mId('Mavjud xato kodlari'), valueText: 'P0300' },
    { measurementId: mId('Lyuft bormi?'), value: 0 },
    { measurementId: mId('Tosol konturi'), valueText: 'Asosiy' },
  ];

  await test('the job view exposes slots (uncovered) and kind metadata', async () => {
    assert.deepEqual(step1.photoSlots.map((s: any) => [s.code, s.covered]), [['P01', false], ['P02', false]]);
    assert.deepEqual(step1.photoProgress, { have: 0, need: 2 });
    assert.equal(step1.measurements.find((m: any) => m.kind === 'SELECT').options.length, 2);
  });

  await test('a slotted step only accepts photos bound to one of its own slots', async () => {
    const none = await upload(photos, ustaCookie);
    assert.equal(none.status, 422);
    assert.equal(none.body.error.code, 'PHOTO_SLOT_REQUIRED');
    const foreign = await db('checklist_step_photo_slots').whereNot({ step_id: step1.templateStepId }).first();
    if (foreign) assert.equal((await upload(photos, ustaCookie, { slotId: String(foreign.id) })).status, 400);
    assert.equal((await upload(photos, ustaCookie, { slotId: 'abc' })).status, 400);
  });

  await test('completion names the missing slot, not just a count', async () => {
    const p01 = step1.photoSlots[0].id;
    const up = await upload(photos, ustaCookie, { slotId: String(p01) });
    assert.equal(up.status, 201, JSON.stringify(up.body));
    assert.equal(up.body.photo.slotId, p01);
    // A second P01 shot REPLACES the first (deleted) — and never stands in for P02.
    const again = await upload(photos, ustaCookie, { slotId: String(p01) });
    assert.equal(again.status, 201);
    const first = await db('job_photos').where({ id: up.body.photo.id }).first();
    assert.equal(first.status, 'REMOVED');
    assert.equal(first.failure_reason, 'REPLACED');
    await assert.rejects(fs.access(path.resolve('./uploads', first.storage_key)), 'replaced object is deleted');
    const res = await complete(step1.id, { measurements: goodAnswers });
    assert.equal(res.status, 422);
    assert.equal(res.body.error.code, 'PHOTOS_REQUIRED');
    assert.match(JSON.stringify(res.body.error.details), /P02 Odometr/);
    assert.ok(!JSON.stringify(res.body.error.details).includes('P01'));
  });

  await test('wrong-kind and HARD-mismatch answers are rejected', async () => {
    assert.equal((await upload(photos, ustaCookie, { slotId: String(step1.photoSlots[1].id) })).status, 201);
    const withAnswer = (name: string, answer: Record<string, unknown>) =>
      goodAnswers.map((a) => (a.measurementId === mId(name) ? { measurementId: a.measurementId, ...answer } : a));

    const unknownOption = await complete(step1.id, { measurements: withAnswer('Tosol konturi', { valueText: 'Boshqa' }) });
    assert.equal(unknownOption.status, 422);
    assert.equal(unknownOption.body.error.code, 'OUT_OF_RANGE');

    const wrongOption = await complete(step1.id, { measurements: withAnswer('Tosol konturi', { valueText: 'Pechka' }), note: 'izoh' });
    assert.equal(wrongOption.status, 422, 'HARD select mismatch is not rescued by a note');
    assert.match(JSON.stringify(wrongOption.body.error.details), /Asosiy/);

    const luft = await complete(step1.id, { measurements: withAnswer('Lyuft bormi?', { value: 1 }) });
    assert.equal(luft.status, 422);
    const notBool = await complete(step1.id, { measurements: withAnswer('Lyuft bormi?', { value: 0.5 }) });
    assert.equal(notBool.status, 422);

    const emptyText = await complete(step1.id, { measurements: withAnswer('Mavjud xato kodlari', { valueText: '' }) });
    assert.equal(emptyText.status, 422);

    assert.equal(Number(((await db('step_measurements').where({ job_step_id: step1.id }).count({ c: '*' })) as any)[0].c), 0);
  });

  await test('a NOTE-mode deviation needs a note, then is stored and raises a non-blocking risk', async () => {
    const answers = goodAnswers.map((a) => (a.measurementId === mId('Kompressiya farqi') ? { ...a, value: 14 } : a));
    const noNote = await complete(step1.id, { measurements: answers });
    assert.equal(noNote.status, 422);
    assert.match(JSON.stringify(noNote.body.error.details), /izoh yozish majburiy/);

    const ok = await complete(step1.id, { measurements: answers, note: "3-silindr eski, mijoz ogohlantirildi" });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const view = ok.body.checklist.steps[0];
    assert.equal(view.status, 'COMPLETED');
    const comp = view.measurements.find((m: any) => m.name === 'Kompressiya farqi');
    assert.equal(comp.submittedValue, 14);
    assert.equal(comp.isWithinRange, false);
    assert.equal(view.measurements.find((m: any) => m.name === 'Tosol konturi').submittedText, 'Asosiy');
    assert.equal(view.measurements.find((m: any) => m.name === 'Mavjud xato kodlari').submittedText, 'P0300');
    assert.deepEqual(view.photoSlots.map((s: any) => s.covered), [true, true]);

    const risk = await db('risk_events').where({ job_id: jobId, source: 'MEASUREMENT_OUT_OF_RANGE' }).first();
    assert.ok(risk, 'deviation risk recorded');
    assert.equal(risk.job_step_id, step1.id);
    assert.equal(risk.level, 'HIGH');
    assert.equal(Boolean(risk.blocking), false);
    assert.match(risk.description, /Kompressiya farqi/);
    assert.match(risk.description, /3-silindr eski/);

    const audit = await db('audit_logs').where({ action: 'STEP_COMPLETED', entity_type: 'job_step', entity_id: String(step1.id) }).first();
    const nv = typeof audit.new_value === 'string' ? JSON.parse(audit.new_value) : audit.new_value;
    assert.ok(nv.measurements.some((m: any) => m.valueText === 'Asosiy'));
    assert.ok(nv.measurements.some((m: any) => m.withinRange === false && m.value === 14));
  });

  await test('the completion gate accepts the noted deviation but still enforces HARD rules', async () => {
    const res = await complete(step2.id, { measurements: [{ measurementId: step2.measurements[0].id, value: 0 }] });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const readiness = await http('GET', `/api/v1/jobs/${jobId}/completion`, { cookie: masterCookie });
    assert.equal(readiness.status, 200, JSON.stringify(readiness.body));
    assert.equal(readiness.body.readiness.conditions.measurements, true, JSON.stringify(readiness.body.readiness.reasons));
    assert.equal(readiness.body.readiness.conditions.photos, true, JSON.stringify(readiness.body.readiness.reasons));

    // Tamper: a stored HARD answer that no longer satisfies its rule is caught.
    const hard = await db('checklist_step_measurements').where({ step_id: step1.templateStepId, kind: 'SELECT' }).first();
    await db('step_measurements').where({ job_step_id: step1.id, measurement_id: hard.id }).update({ value_text: 'Pechka' });
    const tampered = await http('GET', `/api/v1/jobs/${jobId}/completion`, { cookie: masterCookie });
    assert.equal(tampered.body.readiness.conditions.measurements, false);
    assert.match(JSON.stringify(tampered.body.readiness.reasons), /Tosol konturi/);
    await db('step_measurements').where({ job_step_id: step1.id, measurement_id: hard.id }).update({ value_text: 'Asosiy' });

    const summary = await http('GET', `/api/v1/jobs/${jobId}/signable-summary`, { cookie: masterCookie });
    assert.equal(summary.status, 200, JSON.stringify(summary.body));
    const s1 = summary.body.summary.steps.find((s: any) => s.jobStepId === step1.id);
    assert.ok(s1.evidence.length === 2 && s1.evidence.every((e: any) => typeof e.slotId === 'number'));
    assert.ok(s1.measurements.some((m: any) => m.valueText === 'P0300'));
    // Numeric rows keep their historical shape: no valueText key at all.
    const s2 = summary.body.summary.steps.find((s: any) => s.jobStepId === step2.id);
    assert.deepEqual(Object.keys(s2.measurements[0]).sort(), ['measurementId', 'value', 'withinRange']);
  });

  await test('a done step can be edited until the job is finished (same attempt, values replaced)', async () => {
    const edit = await http('POST', `/api/v1/jobs/${jobId}/checklist/steps/${step1.id}/edit`, { cookie: ustaCookie });
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    const v1 = edit.body.checklist.steps[0];
    assert.equal(v1.status, 'PENDING');
    assert.equal(v1.isCurrent, true);
    assert.equal(v1.currentAttempt, 1, 'editing keeps the attempt');
    assert.equal(edit.body.checklist.steps[1].status, 'COMPLETED', 'later steps stay done');
    assert.deepEqual(v1.photoSlots.map((x: any) => x.covered), [true, true], 'photos stay in place');
    const twice = await http('POST', `/api/v1/jobs/${jobId}/checklist/steps/${step1.id}/edit`, { cookie: ustaCookie });
    assert.equal(twice.status, 409);
    assert.equal(twice.body.error.code, 'STEP_NOT_DONE');

    // Remove the P02 photo explicitly: row REMOVED, object deleted, slot uncovered.
    const p02 = v1.photos.find((p: any) => p.slotId === step1.photoSlots[1].id);
    const del = await http('DELETE', `${photos}/${p02.id}`, { cookie: ustaCookie });
    assert.equal(del.status, 200, JSON.stringify(del.body));
    const removed = await db('job_photos').where({ id: p02.id }).first();
    assert.equal(removed.status, 'REMOVED');
    await assert.rejects(fs.access(path.resolve('./uploads', removed.storage_key)));
    const blocked = await complete(step1.id, { measurements: goodAnswers });
    assert.equal(blocked.status, 422);
    assert.equal(blocked.body.error.code, 'PHOTOS_REQUIRED');

    assert.equal((await upload(photos, ustaCookie, { slotId: String(step1.photoSlots[1].id) })).status, 201);
    const again = await complete(step1.id, { measurements: goodAnswers });
    assert.equal(again.status, 200, JSON.stringify(again.body));
    const comp = again.body.checklist.steps[0].measurements.find((m: any) => m.name === 'Kompressiya farqi');
    assert.equal(comp.submittedValue, 6, 'the new value replaced the old one');
    assert.equal(again.body.checklist.steps[0].photos.length, 2, 'removed photos are not listed');
    const rows = await db('step_measurements').where({ job_step_id: step1.id, measurement_id: mId('Kompressiya farqi') });
    assert.equal(rows.length, 1);
    assert.ok(again.body.checklist.completedAt, 'checklist complete again');

    const audit = await db('audit_logs').where({ action: 'STEP_EDIT_STARTED', entity_id: String(step1.id) }).first();
    const ov = typeof audit.old_value === 'string' ? JSON.parse(audit.old_value) : audit.old_value;
    assert.ok(ov.measurements.some((m: any) => Number(m.value) === 14), 'old values kept in the audit');
    assert.ok(await db('audit_logs').where({ action: 'PHOTO_REMOVED', entity_id: String(p02.id) }).first());
    const gallery = await http('GET', `/api/v1/jobs/${jobId}/photos?limit=60`, { cookie: masterCookie });
    assert.equal(gallery.status, 200, JSON.stringify(gallery.body));
    assert.ok(!gallery.body.photos.some((p: any) => p.id === p02.id), 'removed photos are not in the report gallery');
  });

  void fx;
  server.close();
  await cleanup();
  await db.destroy();
  console.log(`\nchecklist-kinds: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

run().catch(async (err) => {
  console.error(err);
  try {
    await db.destroy();
  } catch {
    /* ignore */
  }
  process.exit(1);
});
