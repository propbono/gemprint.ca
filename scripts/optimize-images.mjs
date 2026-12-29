// Generates the responsive width variants for card photography.
//
// Card/product/category photos under `public/images/products/` and
// `public/images/categories/` are 1024² / 1152×864 masters (up to 220 KB) that
// were being downloaded in full into 40–360 px slots. This script writes
// `-160`, `-240`, `-400`, `-600` and `-800.webp` variants next to each master
// (never upscaling) so the card components can offer a `srcSet`
// (`src/lib/responsive-image.ts`).
//
// Usage: npm run optimize:images   (idempotent — skips variants newer than the
// master; re-run after replacing a source image or changing the widths).

import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";

const IMAGES_ROOT = path.resolve(process.cwd(), "public/images");
const DIRS = ["products", "categories"];
const WIDTHS = [160, 240, 400, 600, 800];
const QUALITY = 72;
const VARIANT_PATTERN = /-\d+\.webp$/;

async function optimizeDir(dir) {
  const absDir = path.join(IMAGES_ROOT, dir);
  if (!existsSync(absDir)) return;
  const masters = readdirSync(absDir).filter(
    (file) => file.endsWith(".webp") && !VARIANT_PATTERN.test(file)
  );
  for (const file of masters) {
    const src = path.join(absDir, file);
    const meta = await sharp(src).metadata();
    if (!meta.width) continue;
    for (const width of WIDTHS) {
      if (meta.width <= width) continue;
      const out = path.join(absDir, file.replace(/\.webp$/, `-${width}.webp`));
      if (existsSync(out) && statSync(out).mtimeMs >= statSync(src).mtimeMs) {
        continue;
      }
      await sharp(src)
        .resize({ width, withoutEnlargement: true })
        .webp({ quality: QUALITY })
        .toFile(out);
      const before = Math.round(statSync(src).size / 1024);
      const after = Math.round(statSync(out).size / 1024);
      process.stdout.write(
        `${dir}/${path.basename(out)}  ${after} KB (master ${before} KB)\n`
      );
    }
  }
}

for (const dir of DIRS) {
  await optimizeDir(dir);
}
