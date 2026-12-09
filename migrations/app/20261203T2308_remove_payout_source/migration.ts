#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/ddb3b379d2540b370ea04ac4ce8ced5add9651beefb7ba97dd0922e311ad2f10/contract';
import startContract from '../../snapshots/ddb3b379d2540b370ea04ac4ce8ced5add9651beefb7ba97dd0922e311ad2f10/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/f09958d0293b5719b9b748bd8acdcc67150fcc7ffc8915a3009ad42ff03449e5/contract';
import endContract from '../../snapshots/f09958d0293b5719b9b748bd8acdcc67150fcc7ffc8915a3009ad42ff03449e5/contract.json' with { type: 'json' };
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
