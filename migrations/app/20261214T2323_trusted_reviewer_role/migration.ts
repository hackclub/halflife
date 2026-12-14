#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/2927b6f6e9baeaa380ca441ca9ca4f5f07d3e76de98f890249baaeec0eb1dd01/contract';
import endContract from '../../snapshots/2927b6f6e9baeaa380ca441ca9ca4f5f07d3e76de98f890249baaeec0eb1dd01/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/308baeeb6fa6cba9a22665d11ea4de1a46543402e83677eaea6e80ac8eea7666/contract';
import startContract from '../../snapshots/308baeeb6fa6cba9a22665d11ea4de1a46543402e83677eaea6e80ac8eea7666/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [this.addNativeEnumValue({ schema: 'public', typeName: 'Role', value: 'TRUSTED' })];
  }
}

MigrationCLI.run(import.meta.url, M);
