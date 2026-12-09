#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/d8994497c0765cc97f8787747eba36494077d41ccbb1728fcd35d65cb34c65d0/contract';
import endContract from '../../snapshots/d8994497c0765cc97f8787747eba36494077d41ccbb1728fcd35d65cb34c65d0/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/facf4cf5497cd4bd341dd3d9e23ce6d86804738c444e26b32b1aa9ddb2ac2f81/contract';
import startContract from '../../snapshots/facf4cf5497cd4bd341dd3d9e23ce6d86804738c444e26b32b1aa9ddb2ac2f81/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  col,
  fn,
  lit,
  primaryKey,
  sql,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createNativeEnumType({
        schema: 'public',
        typeName: 'ShopPurchaseStatus',
        members: ['PLACED', 'SHIPPED', 'DELIVERED', 'BACKORDERED', 'CANCELLED'],
      }),
      this.createTable({
        schema: 'public',
        table: 'shop_order_purchase',
        columns: [
          col('costCents', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('currency', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('deliveredAt', 'timestamp(3)', {
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('note', 'text', {
            notNull: true,
            default: lit(''),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('orderedAt', 'timestamp(3)', {
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('status', '"ShopPurchaseStatus"', {
            notNull: true,
            default: lit('PLACED'),
            codecRef: { codecId: 'pg/enum@1', typeParams: { typeName: 'ShopPurchaseStatus' } },
          }),
          col('trackingCarrier', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('trackingNumber', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamp(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamp-string@1', typeParams: { precision: 3 } },
          }),
          col('vendorId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('vendorOrderRef', 'text', {
            notNull: true,
            default: lit(''),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('vendorUrl', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'shop_order_purchase_line',
        columns: [
          col('purchaseId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('quantity', 'int4', {
            notNull: true,
            default: lit(1),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('shopOrderId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['purchaseId', 'shopOrderId'])],
      }),
      this.createIndex({
        schema: 'public',
        table: 'shop_order_purchase',
        index: 'shop_order_purchase_vendorId_idx',
        columns: ['vendorId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'shop_order_purchase_line',
        index: 'shop_order_purchase_line_purchaseId_idx_10cddd2f',
        columns: ['purchaseId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'shop_order_purchase_line',
        index: 'shop_order_purchase_line_shopOrderId_idx',
        columns: ['shopOrderId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'shop_order_purchase',
        foreignKey: {
          name: 'shop_order_purchase_vendorId_fkey',
          columns: ['vendorId'],
          references: { schema: 'public', table: 'shop_vendor', columns: ['id'] },
          onDelete: 'restrict',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'shop_order_purchase_line',
        foreignKey: {
          name: 'shop_order_purchase_line_purchaseId_fkey',
          columns: ['purchaseId'],
          references: { schema: 'public', table: 'shop_order_purchase', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'shop_order_purchase_line',
        foreignKey: {
          name: 'shop_order_purchase_line_shopOrderId_fkey',
          columns: ['shopOrderId'],
          references: { schema: 'public', table: 'shop_order', columns: ['id'] },
          onDelete: 'restrict',
          onUpdate: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
