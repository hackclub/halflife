#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/387844a7ee66775a8592cf7d42fd6b001ae98cd2aedfb983041a11fb680224d4/contract';
import endContract from '../../snapshots/387844a7ee66775a8592cf7d42fd6b001ae98cd2aedfb983041a11fb680224d4/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/9ba5c585bb3a30e10223b761449c28ac514e3cbba31fa3a93d102e46e38444d1/contract';
import startContract from '../../snapshots/9ba5c585bb3a30e10223b761449c28ac514e3cbba31fa3a93d102e46e38444d1/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'USER_CANCEL_ORDER',
      }),
      this.addColumn({
        schema: 'public',
        table: 'shop_order',
        column: col('cancellationReason', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'shop_order',
        column: col('cancelledAt', 'timestamp(3)', {
          codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
