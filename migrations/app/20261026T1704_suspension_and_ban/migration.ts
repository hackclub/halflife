#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/92f1f754876444afedd618016f732d62b4ea751b5b050fcc47a7cf3bb4d22c5d/contract';
import startContract from '../../snapshots/92f1f754876444afedd618016f732d62b4ea751b5b050fcc47a7cf3bb4d22c5d/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/d8156db31933684a32f6fe0b2ac8710e0dd3a44c3788caf7cc39068a1edfa0c5/contract';
import endContract from '../../snapshots/d8156db31933684a32f6fe0b2ac8710e0dd3a44c3788caf7cc39068a1edfa0c5/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ADMIN_SUSPEND_USER',
      }),
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ADMIN_UNSUSPEND_USER',
      }),
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ADMIN_BAN_USER',
      }),
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ADMIN_UNBAN_USER',
      }),
      this.addColumn({
        schema: 'public',
        table: 'post',
        column: col('hiddenByBanAt', 'timestamp(3)', {
          codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'post_comment',
        column: col('hiddenByBanAt', 'timestamp(3)', {
          codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'user',
        column: col('banReason', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'user',
        column: col('bannedAt', 'timestamp(3)', {
          codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'user',
        column: col('bannedById', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'user',
        column: col('suspendedById', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'user',
        column: col('suspendedUntil', 'timestamp(3)', {
          codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'user',
        column: col('suspensionReason', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
