#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/03a3f927d1db5e417a2c727f7b929865fc65dd72180824a4a0d0812c6d9f11e1/contract';
import endContract from '../../snapshots/03a3f927d1db5e417a2c727f7b929865fc65dd72180824a4a0d0812c6d9f11e1/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/8d466e15cc3cb7291a19473ed74986fc9e434b068d2f449bc41b63c73a9b0185/contract';
import startContract from '../../snapshots/8d466e15cc3cb7291a19473ed74986fc9e434b068d2f449bc41b63c73a9b0185/contract.json' with { type: 'json' };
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
