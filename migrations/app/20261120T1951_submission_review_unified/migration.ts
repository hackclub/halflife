#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/a0e19220dd81fcbe0852d740df9dfdc0447e4cfdde6816c3b876dff753227148/contract';
import endContract from '../../snapshots/a0e19220dd81fcbe0852d740df9dfdc0447e4cfdde6816c3b876dff753227148/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/16888f620e5374b9e39dc987d1fcf574baccba8c9693b264576c440cda113466/contract';
import startContract from '../../snapshots/16888f620e5374b9e39dc987d1fcf574baccba8c9693b264576c440cda113466/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'submission_review',
        column: col('justification', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'submission_review',
        column: col('unifiedApprovedAt', 'timestamp(3)', {
          codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'submission_review',
        column: col('unifiedApprovedById', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'submission_review',
        column: col('unifiedOverrides', 'jsonb', { codecRef: { codecId: 'pg/jsonb@1' } }),
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'submission_review',
        foreignKey: {
          name: 'submission_review_unifiedApprovedById_fkey',
          columns: ['unifiedApprovedById'],
          references: { schema: 'public', table: 'user', columns: ['id'] },
          onDelete: 'setNull',
          onUpdate: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
