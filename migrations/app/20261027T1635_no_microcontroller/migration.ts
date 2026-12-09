#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/d8156db31933684a32f6fe0b2ac8710e0dd3a44c3788caf7cc39068a1edfa0c5/contract';
import startContract from '../../snapshots/d8156db31933684a32f6fe0b2ac8710e0dd3a44c3788caf7cc39068a1edfa0c5/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/9ba5c585bb3a30e10223b761449c28ac514e3cbba31fa3a93d102e46e38444d1/contract';
import endContract from '../../snapshots/9ba5c585bb3a30e10223b761449c28ac514e3cbba31fa3a93d102e46e38444d1/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'phase_submission',
        column: col('noMicrocontroller', 'bool', {
          notNull: true,
          default: lit(false),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
