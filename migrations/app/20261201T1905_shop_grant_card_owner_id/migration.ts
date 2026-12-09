#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/82c6ffa294f99f1881f2d6417222f2316c968cb78a1ef3c0ef1d35f681658adc/contract';
import endContract from '../../snapshots/82c6ffa294f99f1881f2d6417222f2316c968cb78a1ef3c0ef1d35f681658adc/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/03a3f927d1db5e417a2c727f7b929865fc65dd72180824a4a0d0812c6d9f11e1/contract';
import startContract from '../../snapshots/03a3f927d1db5e417a2c727f7b929865fc65dd72180824a4a0d0812c6d9f11e1/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'hcb_shop_grant_card',
        column: col('hcbOwnerId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
