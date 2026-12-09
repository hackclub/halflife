#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/82c6ffa294f99f1881f2d6417222f2316c968cb78a1ef3c0ef1d35f681658adc/contract';
import startContract from '../../snapshots/82c6ffa294f99f1881f2d6417222f2316c968cb78a1ef3c0ef1d35f681658adc/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/114203ed79e79685a3c049eef9c4a76291d769a84b3396330f60fa3759db4e26/contract';
import endContract from '../../snapshots/114203ed79e79685a3c049eef9c4a76291d769a84b3396330f60fa3759db4e26/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'program_settings',
        column: col('designSubmissionsLastDay', 'text', {
          default: lit('2026-12-20'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
