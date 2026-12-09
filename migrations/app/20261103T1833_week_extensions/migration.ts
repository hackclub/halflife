#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/de2bbd8e56fe4663658a41e3692c2194403bc2115f9e50743c315ba85f4140f8/contract';
import endContract from '../../snapshots/de2bbd8e56fe4663658a41e3692c2194403bc2115f9e50743c315ba85f4140f8/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/1fcb7e6bee7ba8cb4a1c272142a8d22390a61695048f0dc13bdf84cf9f28d0a2/contract';
import startContract from '../../snapshots/1fcb7e6bee7ba8cb4a1c272142a8d22390a61695048f0dc13bdf84cf9f28d0a2/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'week_extension',
        columns: [
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('submissionExtensionUntil', 'timestamp(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('updatedAt', 'timestamp(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('userId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('week', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [primaryKey(['userId', 'week'])],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'week_extension',
        foreignKey: {
          name: 'week_extension_userId_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'user', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
