#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/acc8f885bf9e00c10b0a89bfe3a6e8dbb43e08456e02f872d4ba7940566dc940/contract';
import startContract from '../../snapshots/acc8f885bf9e00c10b0a89bfe3a6e8dbb43e08456e02f872d4ba7940566dc940/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/52a6a86cb5b768b9604afb40ff459e25615a4b2ac68c2d0516a572f646bc245d/contract';
import endContract from '../../snapshots/52a6a86cb5b768b9604afb40ff459e25615a4b2ac68c2d0516a572f646bc245d/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ADMIN_SET_PROJECT_STARTER',
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
