#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/5a368886aa0d18787a758f46d0c24e80a492211e03e8dd135f0180118b23f074/contract';
import endContract from '../../snapshots/5a368886aa0d18787a758f46d0c24e80a492211e03e8dd135f0180118b23f074/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/b95d98973ee76fa535d51ff99d0b9c4c622e3d8f5063605870edc73b594d8a9d/contract';
import startContract from '../../snapshots/b95d98973ee76fa535d51ff99d0b9c4c622e3d8f5063605870edc73b594d8a9d/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ADMIN_UPDATE_GRANT_CARD_LOCK',
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
