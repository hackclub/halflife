#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/c145b400cfa45e96042991a172c9925bfe7dd80687750286461c1f9dbdb9091d/contract';
import endContract from '../../snapshots/c145b400cfa45e96042991a172c9925bfe7dd80687750286461c1f9dbdb9091d/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/f1bfd7635380e4318c03d2320c3efa91d0d6499fafdbc10244d12eee66df7230/contract';
import startContract from '../../snapshots/f1bfd7635380e4318c03d2320c3efa91d0d6499fafdbc10244d12eee66df7230/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'ShopFulfillmentStage',
        value: 'ORDERED',
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
