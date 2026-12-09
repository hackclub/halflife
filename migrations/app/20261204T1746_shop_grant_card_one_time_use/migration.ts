#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/ab56223d8812d3bea58cace3c7ee32958ce95653932ccee214244fb2599d3a92/contract';
import endContract from '../../snapshots/ab56223d8812d3bea58cace3c7ee32958ce95653932ccee214244fb2599d3a92/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/f09958d0293b5719b9b748bd8acdcc67150fcc7ffc8915a3009ad42ff03449e5/contract';
import startContract from '../../snapshots/f09958d0293b5719b9b748bd8acdcc67150fcc7ffc8915a3009ad42ff03449e5/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ADMIN_UPDATE_GRANT_CARD_ONE_TIME_USE',
      }),
      this.addColumn({
        schema: 'public',
        table: 'hcb_shop_grant_card',
        column: col('oneTimeUse', 'bool', {
          notNull: true,
          default: lit(false),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
