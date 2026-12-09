#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/a8463814af4113c5b7a31316dd3269b86cc2da10890bdcfc5a9574bebc48dcbc/contract';
import startContract from '../../snapshots/a8463814af4113c5b7a31316dd3269b86cc2da10890bdcfc5a9574bebc48dcbc/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/f1bfd7635380e4318c03d2320c3efa91d0d6499fafdbc10244d12eee66df7230/contract';
import endContract from '../../snapshots/f1bfd7635380e4318c03d2320c3efa91d0d6499fafdbc10244d12eee66df7230/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'LedgerKind',
        value: 'GRANT_RETURN_COINS',
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
