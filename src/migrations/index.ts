import * as migration_20261216_034600_init from './20261216_034600_init';

export const migrations = [
  {
    up: migration_20261216_034600_init.up,
    down: migration_20261216_034600_init.down,
    name: '20261216_034600_init'
  },
];
