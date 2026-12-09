#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/6ae12a8b670984f542ab0dfcc4ccdbba7fa829345436ead151898c39a0b39505/contract';
import startContract from '../../snapshots/6ae12a8b670984f542ab0dfcc4ccdbba7fa829345436ead151898c39a0b39505/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/acc8f885bf9e00c10b0a89bfe3a6e8dbb43e08456e02f872d4ba7940566dc940/contract';
import endContract from '../../snapshots/acc8f885bf9e00c10b0a89bfe3a6e8dbb43e08456e02f872d4ba7940566dc940/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ADMIN_CREATE_GRANT_CARD_EXPORT',
      }),
      this.createTable({
        schema: 'public',
        table: 'hcb_card_grant_export_batch',
        columns: [
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('createdById', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('fingerprint', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('totalCents', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'hcb_card_grant_export_row',
        columns: [
          col('amountCents', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('batchId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('email', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('themeProjectId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createIndex({
        schema: 'public',
        table: 'hcb_card_grant_export_row',
        index: 'hcb_card_grant_export_row_batchId_idx',
        columns: ['batchId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'hcb_card_grant_export_row',
        index: 'hcb_card_grant_export_row_project_key',
        columns: ['themeProjectId'],
        extras: { unique: true },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'hcb_card_grant_export_row',
        foreignKey: {
          name: 'hcb_card_grant_export_row_batchId_fkey',
          columns: ['batchId'],
          references: { schema: 'public', table: 'hcb_card_grant_export_batch', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'hcb_card_grant_export_row',
        foreignKey: {
          name: 'hcb_card_grant_export_row_themeProjectId_fkey',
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
