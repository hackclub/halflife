#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/3ce2aa74959a0e9512ceaedc6455d49b3f1f517a38535e430398cfd7f8ec12fa/contract';
import endContract from '../../snapshots/3ce2aa74959a0e9512ceaedc6455d49b3f1f517a38535e430398cfd7f8ec12fa/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/f89109429030704a506fb1bd9e9751506d27446bb04840f0cc912a67d52cbc06/contract';
import startContract from '../../snapshots/f89109429030704a506fb1bd9e9751506d27446bb04840f0cc912a67d52cbc06/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'uploaded_object',
        columns: [
          col('byteSize', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('confirmedAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('contentHash', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('contentType', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('folder', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('objectKey', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('userId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createIndex({
        schema: 'public',
        table: 'uploaded_object',
        index: 'uploaded_object_objectKey_key',
        columns: ['objectKey'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'uploaded_object',
        index: 'uploaded_object_user_folder_idx',
        columns: ['userId', 'folder'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'uploaded_object',
        foreignKey: {
          name: 'uploaded_object_userId_fkey',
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
