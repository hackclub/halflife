#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/b22047c44068e35e68916bcd205a5621cfba1e8f3c5a1f36f51a259c8811558c/contract';
import startContract from '../../snapshots/b22047c44068e35e68916bcd205a5621cfba1e8f3c5a1f36f51a259c8811558c/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/b95d98973ee76fa535d51ff99d0b9c4c622e3d8f5063605870edc73b594d8a9d/contract';
import endContract from '../../snapshots/b95d98973ee76fa535d51ff99d0b9c4c622e3d8f5063605870edc73b594d8a9d/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ADMIN_TOP_UP_SHOP_GRANT_CARD',
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
