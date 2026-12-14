#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/308baeeb6fa6cba9a22665d11ea4de1a46543402e83677eaea6e80ac8eea7666/contract';
import endContract from '../../snapshots/308baeeb6fa6cba9a22665d11ea4de1a46543402e83677eaea6e80ac8eea7666/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/6b0189970d96f08a4499a9a01b168382e83117af5d8113414c64d55f3006039f/contract';
import startContract from '../../snapshots/6b0189970d96f08a4499a9a01b168382e83117af5d8113414c64d55f3006039f/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({
        schema: 'public',
        typeName: 'AuditAction',
        value: 'ADMIN_SET_FUNDING_DECLINED',
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
