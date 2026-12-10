#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/2161ff9ba8537261a8282e4d1a3558619b74c71fc5845e2d93fab9b80ebc81db/contract';
import endContract from '../../snapshots/2161ff9ba8537261a8282e4d1a3558619b74c71fc5845e2d93fab9b80ebc81db/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/54b318aec9c260982d6820d4505b1950dfb651ff3a2c84138d9f1748d3ab17bb/contract';
import startContract from '../../snapshots/54b318aec9c260982d6820d4505b1950dfb651ff3a2c84138d9f1748d3ab17bb/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'ReviewDisputeOutcome',
        value: 'superseded',
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
