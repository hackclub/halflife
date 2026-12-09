#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/9887a4349e4cd299a9c5ca7f4ab482f4f0bd92dd402e9b3b63cb5c168222e297/contract';
import endContract from '../../snapshots/9887a4349e4cd299a9c5ca7f4ab482f4f0bd92dd402e9b3b63cb5c168222e297/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/dc8aa98a704956897e7dd676012b1c988ea44fa9a903318196228b478423a523/contract';
import startContract from '../../snapshots/dc8aa98a704956897e7dd676012b1c988ea44fa9a903318196228b478423a523/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'hcb_buffer_top_up',
        columns: [
          col('amountCents', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('disbursementKey', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('hcbCardGrantId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('hcbCreatedAt', 'timestamp(3)', {
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('memo', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('observedAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createIndex({
        schema: 'public',
        table: 'hcb_buffer_top_up',
        index: 'hcb_buffer_top_up_disbursementKey_key',
        columns: ['disbursementKey'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'hcb_buffer_top_up',
        index: 'hcb_buffer_top_up_hcbCardGrantId_idx',
        columns: ['hcbCardGrantId'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
