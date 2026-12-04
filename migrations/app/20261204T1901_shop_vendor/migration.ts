#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/5cba9cf6b4b105fd9c128d96130a7b45bcba0199b32de6c3a6a6941971bc6111/contract';
import startContract from '../../snapshots/5cba9cf6b4b105fd9c128d96130a7b45bcba0199b32de6c3a6a6941971bc6111/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/bcbd671bed7bb34db893958ee39cb513450021de6700962aeffabf2a4e680901/contract';
import endContract from '../../snapshots/bcbd671bed7bb34db893958ee39cb513450021de6700962aeffabf2a4e680901/contract.json' with { type: 'json' };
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
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ADMIN_CREATE_SHOP_VENDOR',
      }),
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ADMIN_UPDATE_SHOP_VENDOR',
      }),
      this.createTable({
        schema: 'public',
        table: 'shop_vendor',
        columns: [
          col('archivedAt', 'timestamp(3)', {
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('name', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('slug', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('sourceNote', 'text', {
            notNull: true,
            default: lit(''),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('updatedAt', 'timestamp(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addUnique({
        schema: 'public',
        table: 'shop_vendor',
        constraint: 'shop_vendor_slug_key',
        columns: ['slug'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
