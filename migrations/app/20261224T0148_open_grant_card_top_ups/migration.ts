#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/021ed1c81b2830c6c3578e354e8d4dde4e45df1c18e2136863c5e77c57c2bcb3/contract';
import startContract from '../../snapshots/021ed1c81b2830c6c3578e354e8d4dde4e45df1c18e2136863c5e77c57c2bcb3/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/639842fbd127bd6bd9f366b8689e053f6ba0aab82f9758d531421cb83d066479/contract';
import endContract from '../../snapshots/639842fbd127bd6bd9f366b8689e053f6ba0aab82f9758d531421cb83d066479/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, primaryKey } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'grant_card_open_top_up',
        columns: [
          col('amountCents', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('auditAction', '"AuditAction"', {
            notNull: true,
            codecRef: { codecId: 'pg/enum@1', typeParams: { typeName: 'AuditAction' } },
          }),
          col('cardId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('chargedCoins', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('debited', 'jsonb', { notNull: true, codecRef: { codecId: 'pg/jsonb@1' } }),
          col('fromCents', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('metadata', 'jsonb', { notNull: true, codecRef: { codecId: 'pg/jsonb@1' } }),
          col('refundNote', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('startedAt', 'timestamp(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('startedById', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('targetId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('targetType', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('themeProjectId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('userId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['cardId'])],
      }),
      this.createIndex({
        schema: 'public',
        table: 'grant_card_open_top_up',
        index: 'grant_card_open_top_up_userId_idx',
        columns: ['userId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'grant_card_open_top_up',
        foreignKey: {
          name: 'grant_card_open_top_up_userId_fkey',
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
