#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/a65fa90f6d526c51b6a25a3ad5f84bcc06f1d45d2a9ffb11386c43f35420073d/contract';
import endContract from '../../snapshots/a65fa90f6d526c51b6a25a3ad5f84bcc06f1d45d2a9ffb11386c43f35420073d/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/d8994497c0765cc97f8787747eba36494077d41ccbb1728fcd35d65cb34c65d0/contract';
import startContract from '../../snapshots/d8994497c0765cc97f8787747eba36494077d41ccbb1728fcd35d65cb34c65d0/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ADMIN_CREATE_SHOP_PURCHASE',
      }),
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ADMIN_UPDATE_SHOP_PURCHASE',
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
