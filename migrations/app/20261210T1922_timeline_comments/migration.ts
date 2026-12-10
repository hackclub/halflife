#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/544871eed6d45860b94585208256a3dcc366a8ccd65a4e758e29aa1bcc125fc4/contract';
import startContract from '../../snapshots/544871eed6d45860b94585208256a3dcc366a8ccd65a4e758e29aa1bcc125fc4/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/abed80ff07ec4d7c1892e5ae86ee1d0126fb9cea0e4f07ca59d5be63c70a0df3/contract';
import endContract from '../../snapshots/abed80ff07ec4d7c1892e5ae86ee1d0126fb9cea0e4f07ca59d5be63c70a0df3/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createNativeEnumType({
        schema: 'public',
        typeName: 'TimelineCommentTargetKind',
        members: ['DECISION', 'RESUBMISSION', 'DISPUTE_MESSAGE', 'DISPUTE_NOTE', 'DISPUTE_OUTCOME'],
      }),
      this.createTable({
        schema: 'public',
        table: 'TimelineComment',
        columns: [
          col('authorId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('body', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('targetId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('targetKind', '"TimelineCommentTargetKind"', {
            notNull: true,
            codecRef: {
              codecId: 'pg/enum@1',
              typeParams: { typeName: 'TimelineCommentTargetKind' },
            },
          }),
          col('themeProjectId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createIndex({
        schema: 'public',
        table: 'TimelineComment',
        index: 'timeline_comment_target_idx',
        columns: ['targetKind', 'targetId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'TimelineComment',
        index: 'timeline_comment_themeProjectId_idx',
        columns: ['themeProjectId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'TimelineComment',
        foreignKey: {
          name: 'TimelineComment_themeProjectId_fkey',
          columns: ['themeProjectId'],
          references: { schema: 'public', table: 'theme_project', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'TimelineComment',
        foreignKey: {
          name: 'TimelineComment_authorId_fkey',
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
