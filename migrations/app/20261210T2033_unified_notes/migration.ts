#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/abed80ff07ec4d7c1892e5ae86ee1d0126fb9cea0e4f07ca59d5be63c70a0df3/contract';
import startContract from '../../snapshots/abed80ff07ec4d7c1892e5ae86ee1d0126fb9cea0e4f07ca59d5be63c70a0df3/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/f0d3e5fdcf6e5a17b4a73c14895049e08fe10ddd3cdb737a4a7f116b3aaff439/contract';
import endContract from '../../snapshots/f0d3e5fdcf6e5a17b4a73c14895049e08fe10ddd3cdb737a4a7f116b3aaff439/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  col,
  fn,
  lit,
  primaryKey,
  sql,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'unified_note',
        columns: [
          col('authorId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('body', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('kind', 'text', {
            notNull: true,
            default: lit('note'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('resolvedAt', 'timestamp(3)', {
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('resolvedById', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('reviewId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createIndex({
        schema: 'public',
        table: 'unified_note',
        index: 'unified_note_reviewId_idx',
        columns: ['reviewId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'unified_note',
        foreignKey: {
          name: 'unified_note_reviewId_fkey',
          columns: ['reviewId'],
          references: { schema: 'public', table: 'submission_review', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'unified_note',
        foreignKey: {
          name: 'unified_note_authorId_fkey',
          columns: ['authorId'],
          references: { schema: 'public', table: 'user', columns: ['id'] },
          onDelete: 'restrict',
          onUpdate: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
