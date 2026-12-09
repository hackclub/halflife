#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/d36abd01c1de6935da4fb280a8dca30589f16c7cdeae97772df796f4b997bdfe/contract';
import startContract from '../../snapshots/d36abd01c1de6935da4fb280a8dca30589f16c7cdeae97772df796f4b997bdfe/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/1e3bfbfd45545058cb927f3df1e4f0c27ce51cfb28e096e9e5d1541b7795a7f8/contract';
import endContract from '../../snapshots/1e3bfbfd45545058cb927f3df1e4f0c27ce51cfb28e096e9e5d1541b7795a7f8/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'hackatime_link',
        column: col('cachedOverlap', 'jsonb', { codecRef: { codecId: 'pg/jsonb@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'hackatime_link',
        column: col('overlapFetchError', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'hackatime_link',
        column: col('overlapFetchedAt', 'timestamp(3)', {
          codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
