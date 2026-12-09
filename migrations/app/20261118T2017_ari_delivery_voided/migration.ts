#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/b2084b04360755eff818fb79966cd9e5f13d521425c8cb48950efe7acae7c6ab/contract';
import endContract from '../../snapshots/b2084b04360755eff818fb79966cd9e5f13d521425c8cb48950efe7acae7c6ab/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/3ce2aa74959a0e9512ceaedc6455d49b3f1f517a38535e430398cfd7f8ec12fa/contract';
import startContract from '../../snapshots/3ce2aa74959a0e9512ceaedc6455d49b3f1f517a38535e430398cfd7f8ec12fa/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'ari_webhook_delivery',
        column: col('voidedAt', 'timestamp(3)', {
          codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
