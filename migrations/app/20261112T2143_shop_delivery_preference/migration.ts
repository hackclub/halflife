#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/71828ea2c54e011c8b0d939b0a601d14890e5b6b8dbc79643b4bba183a0b1bee/contract';
import startContract from '../../snapshots/71828ea2c54e011c8b0d939b0a601d14890e5b6b8dbc79643b4bba183a0b1bee/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/6ad3721a501bbb03ba40afd7afaa14d2bea879e779fa140e510816ec26bcd38c/contract';
import endContract from '../../snapshots/6ad3721a501bbb03ba40afd7afaa14d2bea879e779fa140e510816ec26bcd38c/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createNativeEnumType({
        schema: 'public',
        typeName: 'ShopDeliveryPreference',
        members: ['SHIP', 'GRANT_CARD'],
      }),
      this.addColumn({
        schema: 'public',
        table: 'shop_order',
        column: col('deliveryPreference', '"ShopDeliveryPreference"', {
          codecRef: { codecId: 'pg/enum@1', typeParams: { typeName: 'ShopDeliveryPreference' } },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
