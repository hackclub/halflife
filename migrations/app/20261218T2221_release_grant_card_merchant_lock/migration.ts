#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/40edac13e17be9d77917fa7518d747bb9fb0c26e195231206e6c9add355156c4/contract';
import endContract from '../../snapshots/40edac13e17be9d77917fa7518d747bb9fb0c26e195231206e6c9add355156c4/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/f89cfae34b03d72f89e58440b8ccbd6923850c7f89977c3f0c188665a87dd9b3/contract';
import startContract from '../../snapshots/f89cfae34b03d72f89e58440b8ccbd6923850c7f89977c3f0c188665a87dd9b3/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'hcb_shop_grant_card',
        column: col('merchantLockReleased', 'bool', {
          notNull: true,
          default: lit(false),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
