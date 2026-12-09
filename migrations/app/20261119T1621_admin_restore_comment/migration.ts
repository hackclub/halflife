#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/0ec7bdd8e85204cbbd0a8f9a7159bd9cc786ea27b191f067b72ddab428f9046c/contract';
import startContract from '../../snapshots/0ec7bdd8e85204cbbd0a8f9a7159bd9cc786ea27b191f067b72ddab428f9046c/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/0d862f30367ec2880f781ea9246a372e2c4c7931a4d49463d7bc315a2348a693/contract';
import endContract from '../../snapshots/0d862f30367ec2880f781ea9246a372e2c4c7931a4d49463d7bc315a2348a693/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ADMIN_RESTORE_COMMENT',
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
