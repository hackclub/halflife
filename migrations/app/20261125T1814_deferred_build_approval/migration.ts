#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/cbe9a9232b04f951bd57bd294f32324c38aa7fb997b81d40b74d75f890f322cb/contract';
import startContract from '../../snapshots/cbe9a9232b04f951bd57bd294f32324c38aa7fb997b81d40b74d75f890f322cb/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/a8463814af4113c5b7a31316dd3269b86cc2da10890bdcfc5a9574bebc48dcbc/contract';
import endContract from '../../snapshots/a8463814af4113c5b7a31316dd3269b86cc2da10890bdcfc5a9574bebc48dcbc/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'deferred_build_approval',
        columns: [
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('decision', 'jsonb', { notNull: true, codecRef: { codecId: 'pg/jsonb@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('submissionId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createIndex({
        schema: 'public',
        table: 'deferred_build_approval',
        index: 'deferred_build_approval_submissionId_key',
        columns: ['submissionId'],
        extras: { unique: true },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'deferred_build_approval',
        foreignKey: {
          name: 'deferred_build_approval_submissionId_fkey',
          columns: ['submissionId'],
          references: { schema: 'public', table: 'phase_submission', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
