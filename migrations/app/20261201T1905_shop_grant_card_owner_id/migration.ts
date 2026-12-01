#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/519b10a4311093d039bc504d1f563184b01fa136be969a67556ce404538a91d6/contract';
import endContract from '../../snapshots/519b10a4311093d039bc504d1f563184b01fa136be969a67556ce404538a91d6/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/5a368886aa0d18787a758f46d0c24e80a492211e03e8dd135f0180118b23f074/contract';
import startContract from '../../snapshots/5a368886aa0d18787a758f46d0c24e80a492211e03e8dd135f0180118b23f074/contract.json' with { type: 'json' };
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
