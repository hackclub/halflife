#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/021ed1c81b2830c6c3578e354e8d4dde4e45df1c18e2136863c5e77c57c2bcb3/contract';
import endContract from '../../snapshots/021ed1c81b2830c6c3578e354e8d4dde4e45df1c18e2136863c5e77c57c2bcb3/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/27ae633a76a2dfe6b49aa43a94c857b4862f3f5e1ff4c19d32c2f87eed7d9709/contract';
import startContract from '../../snapshots/27ae633a76a2dfe6b49aa43a94c857b4862f3f5e1ff4c19d32c2f87eed7d9709/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'review_check',
        columns: [
          col('applied', 'jsonb', { codecRef: { codecId: 'pg/jsonb@1' } }),
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('error', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('inputDigest', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('kind', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('model', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('result', 'jsonb', { codecRef: { codecId: 'pg/jsonb@1' } }),
          col('themeProjectId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('verdict', 'jsonb', { codecRef: { codecId: 'pg/jsonb@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createIndex({
        schema: 'public',
        table: 'review_check',
        index: 'review_check_themeProjectId_kind_inputDigest_key',
        columns: ['themeProjectId', 'kind', 'inputDigest'],
        extras: { unique: true },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'review_check',
        foreignKey: {
          name: 'review_check_themeProjectId_fkey',
          columns: ['themeProjectId'],
          references: { schema: 'public', table: 'theme_project', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
