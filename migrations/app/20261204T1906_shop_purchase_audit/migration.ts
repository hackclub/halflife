#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/6d5b737a6d79b75c6c5c8dac81cf0b4fe24f11ad2171ada8e9e1c4fc30c4934c/contract';
import endContract from '../../snapshots/6d5b737a6d79b75c6c5c8dac81cf0b4fe24f11ad2171ada8e9e1c4fc30c4934c/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/72f145167bdbd8694173ec7010954b658c0743ff3c3096fed21a0a11c96e3706/contract';
import startContract from '../../snapshots/72f145167bdbd8694173ec7010954b658c0743ff3c3096fed21a0a11c96e3706/contract.json' with { type: 'json' };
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
