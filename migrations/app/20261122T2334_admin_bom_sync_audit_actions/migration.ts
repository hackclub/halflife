#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/d36abd01c1de6935da4fb280a8dca30589f16c7cdeae97772df796f4b997bdfe/contract';
import endContract from '../../snapshots/d36abd01c1de6935da4fb280a8dca30589f16c7cdeae97772df796f4b997bdfe/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/ebb3c1f31f5f7e8de56566930ea3fa20deee135f90b9f93ef5de0d078fc4f39d/contract';
import startContract from '../../snapshots/ebb3c1f31f5f7e8de56566930ea3fa20deee135f90b9f93ef5de0d078fc4f39d/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ADMIN_SYNC_BOM',
      }),
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ADMIN_UNDO_BOM_SYNC',
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
