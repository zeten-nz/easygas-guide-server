import type { Knex } from 'knex';

/**
 * Checklist field kinds + named photo slots (universal GBU template).
 *
 * Measurement DEFINITIONS gain a kind beyond plain numbers:
 *   NUMBER  — unit + inclusive min/max (unchanged behaviour, the default)
 *   BOOLEAN — yes/no; expected_value 1/0 (NULL = any answer is fine)
 *   SELECT  — one of `options`; expected_text = the required option (NULL = any)
 *   TEXT    — free text (error codes, firmware version); never out of range
 * and a limit mode:
 *   HARD — an out-of-range answer blocks the step (previous behaviour)
 *   NOTE — an out-of-range answer is accepted only with a step note and
 *          raises a MEASUREMENT_OUT_OF_RANGE risk record.
 *
 * Actual values: `value` becomes nullable (TEXT/SELECT answers live in
 * `value_text`). Existing rows are NUMBER/HARD, so behaviour is unchanged.
 *
 * Photo slots: a step may name its required photos (P01 "Odometr" …). A job
 * photo may point at the slot it satisfies. Steps without slots keep the
 * plain `required_photos` count.
 *
 * MySQL DDL is non-transactional — hasColumn/hasTable guards make the
 * migration safe to re-run after a partial failure.
 */
export async function up(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasColumn('checklist_step_measurements', 'kind'))) {
    await knex.schema.alterTable('checklist_step_measurements', (t) => {
      t.string('kind', 10).notNullable().defaultTo('NUMBER');
      t.json('options').nullable();
      t.string('expected_text', 100).nullable();
      t.string('limit_mode', 10).notNullable().defaultTo('HARD');
    });
  }

  if (!(await knex.schema.hasColumn('step_measurements', 'value_text'))) {
    await knex.schema.alterTable('step_measurements', (t) => {
      t.string('value_text', 500).nullable();
    });
  }
  await knex.schema.alterTable('step_measurements', (t) => {
    t.decimal('value', 12, 3).nullable().alter();
  });

  if (!(await knex.schema.hasTable('checklist_step_photo_slots'))) {
    await knex.schema.createTable('checklist_step_photo_slots', (t) => {
      t.increments('id').primary();
      t.integer('step_id').unsigned().notNullable().references('id').inTable('checklist_steps').onDelete('CASCADE');
      t.integer('sort_order').unsigned().notNullable();
      t.string('code', 20).notNullable();
      t.string('label', 150).notNullable();
      t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());

      t.index(['step_id', 'sort_order'], 'idx_csps_step_order');
    });
  }

  if (!(await knex.schema.hasColumn('job_photos', 'slot_id'))) {
    await knex.schema.alterTable('job_photos', (t) => {
      // RESTRICT: a slot of a PUBLISHED version is immutable, so evidence can
      // never lose the slot it was taken for.
      t.integer('slot_id').unsigned().nullable().references('id').inTable('checklist_step_photo_slots').onDelete('RESTRICT');
    });
  }
}

export async function down(knex: Knex): Promise<void> {
  // Non-numeric answers have no numeric representation — refuse to silently
  // destroy them, and check BEFORE touching anything so nothing is half-undone.
  const [{ c }] = (await knex('step_measurements').whereNull('value').count({ c: '*' })) as [{ c: number | string }];
  if (Number(c) > 0) {
    throw new Error(`Cannot roll back: ${c} step_measurements rows hold non-numeric answers (value IS NULL)`);
  }

  if (await knex.schema.hasColumn('job_photos', 'slot_id')) {
    await knex.schema.alterTable('job_photos', (t) => {
      t.dropForeign(['slot_id']);
      t.dropColumn('slot_id');
    });
  }
  await knex.schema.dropTableIfExists('checklist_step_photo_slots');

  await knex.schema.alterTable('step_measurements', (t) => {
    t.decimal('value', 12, 3).notNullable().alter();
  });
  if (await knex.schema.hasColumn('step_measurements', 'value_text')) {
    await knex.schema.alterTable('step_measurements', (t) => {
      t.dropColumn('value_text');
    });
  }

  if (await knex.schema.hasColumn('checklist_step_measurements', 'kind')) {
    await knex.schema.alterTable('checklist_step_measurements', (t) => {
      t.dropColumn('kind');
      t.dropColumn('options');
      t.dropColumn('expected_text');
      t.dropColumn('limit_mode');
    });
  }
}
