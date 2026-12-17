#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/2e7a267f03a7866ef129f3cd7da5266185e6af2ae1948fcea1936508ea7e2e1e/contract';
import startContract from '../../snapshots/2e7a267f03a7866ef129f3cd7da5266185e6af2ae1948fcea1936508ea7e2e1e/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/4544b0c556a2b8ebb962f23dd374bf1fc8f80b6232874d75cdefe771b3b2f989/contract';
import endContract from '../../snapshots/4544b0c556a2b8ebb962f23dd374bf1fc8f80b6232874d75cdefe771b3b2f989/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'user',
        column: col('profileBannerLink', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
