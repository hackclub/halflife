#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/320f0da838c8f917389803e0f76acb34b266242394541fa681e52501222426da/contract';
import startContract from '../../snapshots/320f0da838c8f917389803e0f76acb34b266242394541fa681e52501222426da/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/6d5cd37a52f2cf0b2b2b4ae618afb32e64ec2942604b1377d7ff12130850a390/contract';
import endContract from '../../snapshots/6d5cd37a52f2cf0b2b2b4ae618afb32e64ec2942604b1377d7ff12130850a390/contract.json' with { type: 'json' };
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
