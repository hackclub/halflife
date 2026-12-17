#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/4544b0c556a2b8ebb962f23dd374bf1fc8f80b6232874d75cdefe771b3b2f989/contract';
import startContract from '../../snapshots/4544b0c556a2b8ebb962f23dd374bf1fc8f80b6232874d75cdefe771b3b2f989/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/f89cfae34b03d72f89e58440b8ccbd6923850c7f89977c3f0c188665a87dd9b3/contract';
import endContract from '../../snapshots/f89cfae34b03d72f89e58440b8ccbd6923850c7f89977c3f0c188665a87dd9b3/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'LedgerKind',
        value: 'JOURNAL_RECOVERY',
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
