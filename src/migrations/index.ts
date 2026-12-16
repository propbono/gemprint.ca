import * as migration_20261216_034600_init from './20261216_034600_init';
import * as migration_20261216_194538_storefront_products from './20261216_194538_storefront_products';

export const migrations = [
  {
    up: migration_20261216_034600_init.up,
    down: migration_20261216_034600_init.down,
    name: '20261216_034600_init',
  },
  {
    up: migration_20261216_194538_storefront_products.up,
    down: migration_20261216_194538_storefront_products.down,
    name: '20261216_194538_storefront_products'
  },
];
