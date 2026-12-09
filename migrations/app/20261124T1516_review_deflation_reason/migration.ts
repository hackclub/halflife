#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/1e3bfbfd45545058cb927f3df1e4f0c27ce51cfb28e096e9e5d1541b7795a7f8/contract';
import startContract from '../../snapshots/1e3bfbfd45545058cb927f3df1e4f0c27ce51cfb28e096e9e5d1541b7795a7f8/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/ec0355332d2e0cd5d90181480688f1d7fe019552279b53b856ed4219298b51b0/contract';
import endContract from '../../snapshots/ec0355332d2e0cd5d90181480688f1d7fe019552279b53b856ed4219298b51b0/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'submission_review',
        column: col('deflationReason', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
