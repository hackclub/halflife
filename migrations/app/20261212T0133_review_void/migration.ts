#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/709240ccf083a4792e9face9467574692f0fbaff1021fe88a7300106bd001406/contract';
import endContract from '../../snapshots/709240ccf083a4792e9face9467574692f0fbaff1021fe88a7300106bd001406/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/f0d3e5fdcf6e5a17b4a73c14895049e08fe10ddd3cdb737a4a7f116b3aaff439/contract';
import startContract from '../../snapshots/f0d3e5fdcf6e5a17b4a73c14895049e08fe10ddd3cdb737a4a7f116b3aaff439/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'submission_review',
        column: col('voidReason', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'submission_review',
        column: col('voidedAt', 'timestamp(3)', {
          codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'submission_review',
        column: col('voidedById', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
