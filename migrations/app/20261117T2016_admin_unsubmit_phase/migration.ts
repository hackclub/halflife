#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/fc84c20b54163369ae2da4b211e9fa8d6888c5b76f952af73072e0378f731f07/contract';
import endContract from '../../snapshots/fc84c20b54163369ae2da4b211e9fa8d6888c5b76f952af73072e0378f731f07/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/2052c541f39a832791359b063c19bae050a8da38f7c43b2afa04f070cd6771fa/contract';
import startContract from '../../snapshots/2052c541f39a832791359b063c19bae050a8da38f7c43b2afa04f070cd6771fa/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ADMIN_UNSUBMIT_PHASE',
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
