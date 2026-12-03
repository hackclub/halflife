#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/0275557eaaeb3caec6b4a119623039778f8a8961f9497528d8750c75c33463c4/contract';
import endContract from '../../snapshots/0275557eaaeb3caec6b4a119623039778f8a8961f9497528d8750c75c33463c4/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/a28e2e67674636120048c3ba314ceb7208c41fd534112ea942044fe684aa89ae/contract';
import startContract from '../../snapshots/a28e2e67674636120048c3ba314ceb7208c41fd534112ea942044fe684aa89ae/contract.json' with { type: 'json' };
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
