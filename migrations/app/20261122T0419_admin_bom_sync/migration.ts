#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/3f193ba2bed8b5db717d914118be8b5f99680026f1a89d274b26f53cac9bf35c/contract';
import endContract from '../../snapshots/3f193ba2bed8b5db717d914118be8b5f99680026f1a89d274b26f53cac9bf35c/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/16888f620e5374b9e39dc987d1fcf574baccba8c9693b264576c440cda113466/contract';
import startContract from '../../snapshots/16888f620e5374b9e39dc987d1fcf574baccba8c9693b264576c440cda113466/contract.json' with { type: 'json' };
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
