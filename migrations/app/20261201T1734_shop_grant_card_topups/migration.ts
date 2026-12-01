#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/b22047c44068e35e68916bcd205a5621cfba1e8f3c5a1f36f51a259c8811558c/contract';
import endContract from '../../snapshots/b22047c44068e35e68916bcd205a5621cfba1e8f3c5a1f36f51a259c8811558c/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/b4383d62644c73b5a308b6b5e9408fbccb6896027027673741160d63e1bd0d60/contract';
import startContract from '../../snapshots/b4383d62644c73b5a308b6b5e9408fbccb6896027027673741160d63e1bd0d60/contract.json' with { type: 'json' };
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
