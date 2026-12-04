#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/0275557eaaeb3caec6b4a119623039778f8a8961f9497528d8750c75c33463c4/contract';
import startContract from '../../snapshots/0275557eaaeb3caec6b4a119623039778f8a8961f9497528d8750c75c33463c4/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/c05bda94a0305d2244f65d59ba7804c7eaf16d9eb9c25cff57847edcc0c08167/contract';
import endContract from '../../snapshots/c05bda94a0305d2244f65d59ba7804c7eaf16d9eb9c25cff57847edcc0c08167/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropColumn({ schema: 'public', table: 'program_settings', column: 'payoutSource' }),
      this.dropNativeEnumType({ schema: 'public', typeName: 'PayoutSource' }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
