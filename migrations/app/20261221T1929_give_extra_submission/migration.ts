#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/2e493859c6cef64dc7a2aec522f1b752ab00b5ffc7ec1907a417e4111219c32a/contract';
import startContract from '../../snapshots/2e493859c6cef64dc7a2aec522f1b752ab00b5ffc7ec1907a417e4111219c32a/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/3e98299e7303be24cedf63b8add7472ebb364624e912954468c0655ec8635669/contract';
import endContract from '../../snapshots/3e98299e7303be24cedf63b8add7472ebb364624e912954468c0655ec8635669/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ADMIN_GIVE_EXTRA_SUBMISSION',
      }),
      this.addColumn({
        schema: 'public',
        table: 'phase_submission',
        column: col('uncounted', 'bool', {
          notNull: true,
          default: lit(false),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'theme_project',
        column: col('designReopenedUntil', 'timestamp(3)', {
          codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
