#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/ddb3b379d2540b370ea04ac4ce8ced5add9651beefb7ba97dd0922e311ad2f10/contract';
import endContract from '../../snapshots/ddb3b379d2540b370ea04ac4ce8ced5add9651beefb7ba97dd0922e311ad2f10/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/114203ed79e79685a3c049eef9c4a76291d769a84b3396330f60fa3759db4e26/contract';
import startContract from '../../snapshots/114203ed79e79685a3c049eef9c4a76291d769a84b3396330f60fa3759db4e26/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'program_settings',
        column: col('buildSubmissionsLastDay', 'text', {
          default: lit('2027-01-17'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
