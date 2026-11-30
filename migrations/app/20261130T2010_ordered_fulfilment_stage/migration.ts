#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/b4383d62644c73b5a308b6b5e9408fbccb6896027027673741160d63e1bd0d60/contract';
import endContract from '../../snapshots/b4383d62644c73b5a308b6b5e9408fbccb6896027027673741160d63e1bd0d60/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/e8416b730535b9f63ba03117c8eb3e18f820cd54998a96f608fe3716c53d4692/contract';
import startContract from '../../snapshots/e8416b730535b9f63ba03117c8eb3e18f820cd54998a96f608fe3716c53d4692/contract.json' with { type: 'json' };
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
