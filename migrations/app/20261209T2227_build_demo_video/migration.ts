#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/a2a6db5068b48386514b83fbcd31df47f69269e046860be117919f7807fa082a/contract';
import startContract from '../../snapshots/a2a6db5068b48386514b83fbcd31df47f69269e046860be117919f7807fa082a/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/c8a070fbffb2b4c487cd6d670057fb2d023fe77a28e45255fe210fef3d7be041/contract';
import endContract from '../../snapshots/c8a070fbffb2b4c487cd6d670057fb2d023fe77a28e45255fe210fef3d7be041/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'phase_submission',
        column: col('demoVideoKey', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
