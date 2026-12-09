#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/0d862f30367ec2880f781ea9246a372e2c4c7931a4d49463d7bc315a2348a693/contract';
import startContract from '../../snapshots/0d862f30367ec2880f781ea9246a372e2c4c7931a4d49463d7bc315a2348a693/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/05c911e4d0aade6e0522323397dffa14efc056e5b0e4ebdb4f7d02e524612582/contract';
import endContract from '../../snapshots/05c911e4d0aade6e0522323397dffa14efc056e5b0e4ebdb4f7d02e524612582/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'shop_order',
        column: col('grantCardCents', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
