#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/fdcd02a0d8c7206f5f828270b7ce4dad807d12b37e948cf8e43b3fee898e0c6d/contract';
import startContract from '../../snapshots/fdcd02a0d8c7206f5f828270b7ce4dad807d12b37e948cf8e43b3fee898e0c6d/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/dc8aa98a704956897e7dd676012b1c988ea44fa9a903318196228b478423a523/contract';
import endContract from '../../snapshots/dc8aa98a704956897e7dd676012b1c988ea44fa9a903318196228b478423a523/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'AIRTABLE_ADDRESS_GAP',
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
