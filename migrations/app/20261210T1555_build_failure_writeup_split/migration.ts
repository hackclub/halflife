#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/79ca26691c4c13f7694497b51c501a9f775b4c52b4a905b29f5d1cdfd4f385e7/contract';
import endContract from '../../snapshots/79ca26691c4c13f7694497b51c501a9f775b4c52b4a905b29f5d1cdfd4f385e7/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/c8a070fbffb2b4c487cd6d670057fb2d023fe77a28e45255fe210fef3d7be041/contract';
import startContract from '../../snapshots/c8a070fbffb2b4c487cd6d670057fb2d023fe77a28e45255fe210fef3d7be041/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'phase_submission',
        column: col('failureHowToFix', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'phase_submission',
        column: col('failureWhatBroke', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
