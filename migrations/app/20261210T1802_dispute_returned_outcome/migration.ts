#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/2161ff9ba8537261a8282e4d1a3558619b74c71fc5845e2d93fab9b80ebc81db/contract';
import startContract from '../../snapshots/2161ff9ba8537261a8282e4d1a3558619b74c71fc5845e2d93fab9b80ebc81db/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/544871eed6d45860b94585208256a3dcc366a8ccd65a4e758e29aa1bcc125fc4/contract';
import endContract from '../../snapshots/544871eed6d45860b94585208256a3dcc366a8ccd65a4e758e29aa1bcc125fc4/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'ReviewDisputeOutcome',
        value: 'returned',
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
