#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/f951e6af45e90c7af4840a6eb10071d57dd2949e82eb589a8386c8837fc6aef8/contract';
import endContract from '../../snapshots/f951e6af45e90c7af4840a6eb10071d57dd2949e82eb589a8386c8837fc6aef8/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/c145b400cfa45e96042991a172c9925bfe7dd80687750286461c1f9dbdb9091d/contract';
import startContract from '../../snapshots/c145b400cfa45e96042991a172c9925bfe7dd80687750286461c1f9dbdb9091d/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'hcb_shop_grant_topup',
        columns: [
          col('amountCents', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('createdById', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('error', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('fromCents', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('grantHashid', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('sentAt', 'timestamp(3)', {
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('shopGrantCardId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('targetCents', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('transactionId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createIndex({
        schema: 'public',
        table: 'hcb_shop_grant_topup',
        index: 'hcb_shop_grant_topup_grantHashid_idx',
        columns: ['grantHashid'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'hcb_shop_grant_topup',
        index: 'hcb_shop_grant_topup_inFlight_key_b51cda50',
        columns: ['shopGrantCardId'],
        extras: { where: sql`("sentAt" IS NULL AND "error" IS NULL)`, unique: true },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'hcb_shop_grant_topup',
        foreignKey: {
          name: 'hcb_shop_grant_topup_shopGrantCardId_fkey',
          columns: ['shopGrantCardId'],
          references: { schema: 'public', table: 'hcb_shop_grant_card', columns: ['id'] },
          onDelete: 'restrict',
          onUpdate: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
