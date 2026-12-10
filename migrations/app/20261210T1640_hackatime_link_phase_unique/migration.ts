#!/usr/bin/env -S bun
import type { Contract as End } from '../../snapshots/54b318aec9c260982d6820d4505b1950dfb651ff3a2c84138d9f1748d3ab17bb/contract';
import endContract from '../../snapshots/54b318aec9c260982d6820d4505b1950dfb651ff3a2c84138d9f1748d3ab17bb/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/79ca26691c4c13f7694497b51c501a9f775b4c52b4a905b29f5d1cdfd4f385e7/contract';
import startContract from '../../snapshots/79ca26691c4c13f7694497b51c501a9f775b4c52b4a905b29f5d1cdfd4f385e7/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropIndex({
        schema: 'public',
        table: 'hackatime_link',
        index: 'hackatime_link_themeProjectId_hackatimeProject_key',
      }),
      this.createIndex({
        schema: 'public',
        table: 'hackatime_link',
        index: 'hackatime_link_themeProjectId_hackatimeProject_phase_key',
        columns: ['themeProjectId', 'hackatimeProject', 'phase'],
        extras: { unique: true },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
