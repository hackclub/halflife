#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/40edac13e17be9d77917fa7518d747bb9fb0c26e195231206e6c9add355156c4/contract';
import startContract from '../../snapshots/40edac13e17be9d77917fa7518d747bb9fb0c26e195231206e6c9add355156c4/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/958595902c0bafc4c45f8fff2c4b4da9abfaf6db5ab6be3e5895b13270e22b3a/contract';
import endContract from '../../snapshots/958595902c0bafc4c45f8fff2c4b4da9abfaf6db5ab6be3e5895b13270e22b3a/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ADMIN_TOP_UP_GRANT_CARD',
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
