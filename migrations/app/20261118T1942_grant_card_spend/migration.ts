#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/f89109429030704a506fb1bd9e9751506d27446bb04840f0cc912a67d52cbc06/contract';
import endContract from '../../snapshots/f89109429030704a506fb1bd9e9751506d27446bb04840f0cc912a67d52cbc06/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/9887a4349e4cd299a9c5ca7f4ab482f4f0bd92dd402e9b3b63cb5c168222e297/contract';
import startContract from '../../snapshots/9887a4349e4cd299a9c5ca7f4ab482f4f0bd92dd402e9b3b63cb5c168222e297/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'hcb_grant_card',
        column: col('spentCents', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
