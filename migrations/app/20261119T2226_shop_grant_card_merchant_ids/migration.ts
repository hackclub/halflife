#!/usr/bin/env -S bun
import type { Contract as Start } from '../../snapshots/c77af598443b043aa186f2894374d7cb942173f7fa5d315746f34262bb268b7b/contract';
import startContract from '../../snapshots/c77af598443b043aa186f2894374d7cb942173f7fa5d315746f34262bb268b7b/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/16888f620e5374b9e39dc987d1fcf574baccba8c9693b264576c440cda113466/contract';
import endContract from '../../snapshots/16888f620e5374b9e39dc987d1fcf574baccba8c9693b264576c440cda113466/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'hcb_shop_grant_card',
        column: col('grantCardMerchantIds', 'text[]', {
          notNull: true,
          default: lit([]),
          codecRef: { codecId: 'pg/text@1', many: true },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'shop_item',
        column: col('grantCardMerchantIds', 'text[]', {
          notNull: true,
          default: lit([]),
          codecRef: { codecId: 'pg/text@1', many: true },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'shop_order',
        column: col('grantCardMerchantIds', 'text[]', {
          notNull: true,
          default: lit([]),
          codecRef: { codecId: 'pg/text@1', many: true },
        }),
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'hcb_shop_grant_card',
        constraint: 'hcb_shop_grant_card_grantCardMerchantIds_elem_not_null_f610ed09',
        expression: sql`array_position("grantCardMerchantIds", NULL) IS NULL`,
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'shop_item',
        constraint: 'shop_item_grantCardMerchantIds_elem_not_null_f610ed09',
        expression: sql`array_position("grantCardMerchantIds", NULL) IS NULL`,
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'shop_order',
        constraint: 'shop_order_grantCardMerchantIds_elem_not_null_f610ed09',
        expression: sql`array_position("grantCardMerchantIds", NULL) IS NULL`,
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
