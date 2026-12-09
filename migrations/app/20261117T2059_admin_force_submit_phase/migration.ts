#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/fc84c20b54163369ae2da4b211e9fa8d6888c5b76f952af73072e0378f731f07/contract';
import startContract from '../../snapshots/fc84c20b54163369ae2da4b211e9fa8d6888c5b76f952af73072e0378f731f07/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/fdcd02a0d8c7206f5f828270b7ce4dad807d12b37e948cf8e43b3fee898e0c6d/contract';
import endContract from '../../snapshots/fdcd02a0d8c7206f5f828270b7ce4dad807d12b37e948cf8e43b3fee898e0c6d/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ADMIN_FORCE_SUBMIT_PHASE',
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
