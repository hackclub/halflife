#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/0ec7bdd8e85204cbbd0a8f9a7159bd9cc786ea27b191f067b72ddab428f9046c/contract';
import endContract from '../../snapshots/0ec7bdd8e85204cbbd0a8f9a7159bd9cc786ea27b191f067b72ddab428f9046c/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/b2084b04360755eff818fb79966cd9e5f13d521425c8cb48950efe7acae7c6ab/contract';
import startContract from '../../snapshots/b2084b04360755eff818fb79966cd9e5f13d521425c8cb48950efe7acae7c6ab/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'HcbGrantCardStatus',
        value: 'RETURNED',
      }),
      this.addColumn({
        schema: 'public',
        table: 'hcb_grant_card',
        column: col('returnedAt', 'timestamp(3)', {
          codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
