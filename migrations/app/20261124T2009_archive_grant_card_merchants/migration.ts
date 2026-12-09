#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/cbe9a9232b04f951bd57bd294f32324c38aa7fb997b81d40b74d75f890f322cb/contract';
import endContract from '../../snapshots/cbe9a9232b04f951bd57bd294f32324c38aa7fb997b81d40b74d75f890f322cb/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/856ed87c1571f4ebd7eba9c06b1e0ad7d4ccdfd18415dac106dde65759c3258a/contract';
import startContract from '../../snapshots/856ed87c1571f4ebd7eba9c06b1e0ad7d4ccdfd18415dac106dde65759c3258a/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'grant_card_merchant',
        column: col('archivedAt', 'timestamp(3)', {
          codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
