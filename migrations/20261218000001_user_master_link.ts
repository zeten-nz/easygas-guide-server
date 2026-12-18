import type { Knex } from 'knex';

/**
 * Team structure: every USTA may be linked in advance (by RAHBAR/ADMIN) to the
 * MASTER who supervises them. The technician never chooses their own master.
 * When set, only that master may decide the USTA's STOP checkpoints.
 *
 * MySQL DDL is non-transactional — the hasColumn guard makes it re-runnable.
 */
export async function up(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasColumn('users', 'master_id'))) {
    await knex.schema.alterTable('users', (t) => {
      t.integer('master_id').unsigned().nullable().after('branch_id');
      t.foreign('master_id', 'users_master_id_fk').references('users.id').onDelete('SET NULL');
      t.index(['master_id'], 'users_master_id_idx');
    });
  }
}

export async function down(knex: Knex): Promise<void> {
  if (await knex.schema.hasColumn('users', 'master_id')) {
    await knex.schema.alterTable('users', (t) => {
      t.dropForeign(['master_id'], 'users_master_id_fk');
      t.dropIndex(['master_id'], 'users_master_id_idx');
      t.dropColumn('master_id');
    });
  }
}
