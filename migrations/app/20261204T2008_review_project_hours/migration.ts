#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/47bbc724bb91cb2995f3f94fd27d87d1baf73ff39ac2fb9ace2a03130386c426/contract';
import endContract from '../../snapshots/47bbc724bb91cb2995f3f94fd27d87d1baf73ff39ac2fb9ace2a03130386c426/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/a65fa90f6d526c51b6a25a3ad5f84bcc06f1d45d2a9ffb11386c43f35420073d/contract';
import startContract from '../../snapshots/a65fa90f6d526c51b6a25a3ad5f84bcc06f1d45d2a9ffb11386c43f35420073d/contract.json' with { type: 'json' };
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
