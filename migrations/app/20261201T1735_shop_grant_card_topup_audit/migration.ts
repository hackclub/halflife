#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/f951e6af45e90c7af4840a6eb10071d57dd2949e82eb589a8386c8837fc6aef8/contract';
import startContract from '../../snapshots/f951e6af45e90c7af4840a6eb10071d57dd2949e82eb589a8386c8837fc6aef8/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/8d466e15cc3cb7291a19473ed74986fc9e434b068d2f449bc41b63c73a9b0185/contract';
import endContract from '../../snapshots/8d466e15cc3cb7291a19473ed74986fc9e434b068d2f449bc41b63c73a9b0185/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ADMIN_TOP_UP_SHOP_GRANT_CARD',
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
