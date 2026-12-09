#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/47bbc724bb91cb2995f3f94fd27d87d1baf73ff39ac2fb9ace2a03130386c426/contract';
import startContract from '../../snapshots/47bbc724bb91cb2995f3f94fd27d87d1baf73ff39ac2fb9ace2a03130386c426/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/2036ce7291757eeb6ea76f4e03bf08375b3467f0d32f22bced3f8923b4c0d278/contract';
import endContract from '../../snapshots/2036ce7291757eeb6ea76f4e03bf08375b3467f0d32f22bced3f8923b4c0d278/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'SYSTEM_AUTO_HIDE_POST',
      }),
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'SYSTEM_AUTO_HIDE_COMMENT',
      }),
      this.addColumn({
        schema: 'public',
        table: 'post',
        column: col('autoHiddenAt', 'timestamp(3)', {
          codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'post',
        column: col('autoHideReportCount', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'post_comment',
        column: col('autoHiddenAt', 'timestamp(3)', {
          codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'post_comment',
        column: col('autoHideReportCount', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'program_settings',
        column: col('autoTakedownReportThreshold', 'int4', {
          notNull: true,
          default: lit(3),
          codecRef: { codecId: 'pg/int4@1' },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
