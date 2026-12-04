#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/5cba9cf6b4b105fd9c128d96130a7b45bcba0199b32de6c3a6a6941971bc6111/contract';
import endContract from '../../snapshots/5cba9cf6b4b105fd9c128d96130a7b45bcba0199b32de6c3a6a6941971bc6111/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/c05bda94a0305d2244f65d59ba7804c7eaf16d9eb9c25cff57847edcc0c08167/contract';
import startContract from '../../snapshots/c05bda94a0305d2244f65d59ba7804c7eaf16d9eb9c25cff57847edcc0c08167/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ADMIN_UPDATE_GRANT_CARD_ONE_TIME_USE',
      }),
      this.addColumn({
        schema: 'public',
        table: 'hcb_shop_grant_card',
        column: col('oneTimeUse', 'bool', {
          notNull: true,
          default: lit(false),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
