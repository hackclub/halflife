#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/2927b6f6e9baeaa380ca441ca9ca4f5f07d3e76de98f890249baaeec0eb1dd01/contract';
import startContract from '../../snapshots/2927b6f6e9baeaa380ca441ca9ca4f5f07d3e76de98f890249baaeec0eb1dd01/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/3df2c439d9f8cdf705c4c8a7a26eb3555e169ef58269dd1a347d38556d2dcc24/contract';
import endContract from '../../snapshots/3df2c439d9f8cdf705c4c8a7a26eb3555e169ef58269dd1a347d38556d2dcc24/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ADMIN_CLOSE_HELP_TICKET',
      }),
      this.addColumn({
        schema: 'public',
        table: 'help_ticket',
        column: col('closeReason', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
