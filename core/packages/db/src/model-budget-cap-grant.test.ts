import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadMigrations } from './migrate.ts';

const migrations = loadMigrations(fileURLToPath(new URL('../drizzle', import.meta.url)));

function statements(sql: string): string[] {
  return sql
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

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
