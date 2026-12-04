import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadMigrations } from './migrate.ts';
import { model_budget_cap } from './schema/budget.ts';

const migrations = loadMigrations(fileURLToPath(new URL('../drizzle', import.meta.url)));

function statements(sql: string): string[] {
  return sql
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

describe('narrowed cap grant (0162, 0163)', () => {
  const revoke = migrations.filter((m) => m.name.startsWith('0162_'));
  const grant = migrations.filter((m) => m.name.startsWith('0163_'));

  it('uses each number once, after 0156', () => {
    expect(revoke.map((m) => m.name)).toEqual(['0162_revoke_model_budget_cap_update_round_op.sql']);
    expect(grant.map((m) => m.name)).toEqual(['0163_grant_model_budget_cap_lock_column_round_op.sql']);
    const names = migrations.map((m) => m.name);
    expect(names.indexOf('0156_grant_model_budget_cap_update_round_op.sql')).toBeLessThan(
      names.indexOf('0162_revoke_model_budget_cap_update_round_op.sql'),
    );
  });

  it('revokes the table-wide UPDATE in one statement', () => {
    expect(statements(revoke[0]?.sql ?? '')).toEqual([
      'REVOKE UPDATE ON model_budget_cap FROM poppy_round_operation',
    ]);
  });

  it('grants UPDATE on one non-money column only, so the role can lock the row but never change the cap', () => {
    const parts = statements(grant[0]?.sql ?? '');
    expect(parts).toEqual(['GRANT UPDATE (created_at) ON model_budget_cap TO poppy_round_operation']);
    expect(parts[0]).not.toContain('cap_micro_usd');
    expect(Object.keys(model_budget_cap)).toContain('created_at');
  });

  it('contains no arn:aws string', () => {
    expect(`${revoke[0]?.sql ?? ''}${grant[0]?.sql ?? ''}`).not.toContain('arn:aws');
  });

  it('leaves no later statement that grants a table-wide or cap_micro_usd UPDATE to the role', () => {
    const later = migrations.filter((m) => m.name >= '0157_');
    for (const m of later) {
      for (const part of statements(m.sql)) {
        if (!/^GRANT\b/i.test(part) || !/model_budget_cap/i.test(part)) continue;
        expect(part, m.name).not.toMatch(/GRANT\s+(?:ALL|UPDATE)\s+ON\s+model_budget_cap/i);
        expect(part, m.name).not.toContain('cap_micro_usd');
      }
    }
  });
});

describe('model budget cap grant migration (0156)', () => {
  const files = migrations.filter((m) => m.name.startsWith('0156_'));

  it('uses the number 0156 exactly once', () => {
    expect(files).toHaveLength(1);
    expect(files[0]?.name).toBe('0156_grant_model_budget_cap_update_round_op.sql');
  });

  it('holds one statement that grants only UPDATE on model_budget_cap to poppy_round_operation', () => {
    const sql = files[0]?.sql ?? '';
    const parts = statements(sql);
    expect(parts).toHaveLength(1);
    expect(parts[0]).toBe('GRANT UPDATE ON model_budget_cap TO poppy_round_operation');
  });

  it('contains no arn:aws string', () => {
    expect(files[0]?.sql ?? '').not.toContain('arn:aws');
  });

  it('leaves the 0118 grant as SELECT only', () => {
    const file = migrations.find((m) => m.name === '0118_grant_model_budget_cap.sql');
    expect(file).toBeDefined();
    const parts = statements(file?.sql ?? '');
    expect(parts).toEqual(['GRANT SELECT ON model_budget_cap TO poppy_public_read, poppy_round_operation']);
  });
});
