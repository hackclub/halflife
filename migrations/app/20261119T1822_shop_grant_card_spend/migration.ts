#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/c87b3f81fd366f5e4dd7c79638d7154a5ac32b2fdf5968b0969fcdc34a549d9c/contract';
import startContract from '../../snapshots/c87b3f81fd366f5e4dd7c79638d7154a5ac32b2fdf5968b0969fcdc34a549d9c/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/c77af598443b043aa186f2894374d7cb942173f7fa5d315746f34262bb268b7b/contract';
import endContract from '../../snapshots/c77af598443b043aa186f2894374d7cb942173f7fa5d315746f34262bb268b7b/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'hcb_shop_grant_card',
        column: col('spentCents', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
