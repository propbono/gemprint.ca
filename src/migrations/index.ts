import * as migration_20261216_034600_init from './20261216_034600_init';
import * as migration_20261216_194538_storefront_products from './20261216_194538_storefront_products';
import * as migration_20261216_210000_storefront_uploads from './20261216_210000_storefront_uploads';
import * as migration_20261217_000000_product_split from './20261217_000000_product_split';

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
  {
    up: migration_20261216_210000_storefront_uploads.up,
    down: migration_20261216_210000_storefront_uploads.down,
    name: '20261216_210000_storefront_uploads'
  },
  {
    up: migration_20261217_000000_product_split.up,
    down: migration_20261217_000000_product_split.down,
    name: '20261217_000000_product_split'
  },
];
