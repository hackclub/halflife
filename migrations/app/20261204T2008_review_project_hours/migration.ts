#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/320f0da838c8f917389803e0f76acb34b266242394541fa681e52501222426da/contract';
import endContract from '../../snapshots/320f0da838c8f917389803e0f76acb34b266242394541fa681e52501222426da/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/6d5b737a6d79b75c6c5c8dac81cf0b4fe24f11ad2171ada8e9e1c4fc30c4934c/contract';
import startContract from '../../snapshots/6d5b737a6d79b75c6c5c8dac81cf0b4fe24f11ad2171ada8e9e1c4fc30c4934c/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'submission_review',
        column: col('projectHours', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
