#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/2e7a267f03a7866ef129f3cd7da5266185e6af2ae1948fcea1936508ea7e2e1e/contract';
import endContract from '../../snapshots/2e7a267f03a7866ef129f3cd7da5266185e6af2ae1948fcea1936508ea7e2e1e/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/3df2c439d9f8cdf705c4c8a7a26eb3555e169ef58269dd1a347d38556d2dcc24/contract';
import startContract from '../../snapshots/3df2c439d9f8cdf705c4c8a7a26eb3555e169ef58269dd1a347d38556d2dcc24/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'user',
        column: col('profileBanner', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
