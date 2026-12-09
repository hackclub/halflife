#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/2052c541f39a832791359b063c19bae050a8da38f7c43b2afa04f070cd6771fa/contract';
import endContract from '../../snapshots/2052c541f39a832791359b063c19bae050a8da38f7c43b2afa04f070cd6771fa/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/94dc330765925302542c3bf3709d28a7ac38104f1e30c0a7b0241d97ec1ca4b1/contract';
import startContract from '../../snapshots/94dc330765925302542c3bf3709d28a7ac38104f1e30c0a7b0241d97ec1ca4b1/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ADMIN_UPDATE_SESSION_HOURS',
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
