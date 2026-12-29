# Compact menu icons for GR IV 1.21

In **Additions**, enable **Modern UI**, then **Compact menu icons**. This experimental option is off by default. It is cleared when switching to Original or selecting more than five ADJ slots.

## Why some English screens showed Chinese

Image Control in shooting mode uses the Modern wheel. It chooses among a dark selected icon and four progressively fainter light icons. The parent Focus row can use a separate value icon on the white selection bar. Several of these images contain Chinese writing in the pixels themselves. Changing language strings did not change those images.

The exporter now derives compact states from the existing live-view badges, such as Vi, Posi, Nega and Std. It uses the corresponding uncaptioned pictograms for Focus, flash, metering and white balance, and keeps the orange dot on the Halo badge. The compact artwork applies in every camera language. The option leaves the native language tables, the language picker and custom look names alone. It adds no new drawing routines on the camera.

Added ratios such as 65:24 use the same transparent 60 × 40 format and seven icon states as 16:9. The number comes from the existing ratio label function. The icon does not change the crop geometry.

The fifth GR Mod feature byte records the option in bit 7 for verified rebuilds. Use a version of GR Mod that supports compact icons to inspect these builds. Earlier versions may not recognize the new record. With the option off, the regular Modern build remains byte-for-byte compatible.

The app saves the camera theme separately from desktop appearance. Older projects that saved only desktop appearance need Modern UI selected again.

## Checks

Run `npm run check`, `npm run typecheck` and `npm test`. Set `GRMOD_GR4_121_FIRMWARE` to a local official 1.21 file to enable the integration check in `core/test/compact-menu.test.ts`. It reads the compiled menu, value and wheel tables from the export, verifies the referenced graphics and compares all native language rows with a normal Modern build.

On the camera, check the shooting menu, ADJ wheel, Focus row and submenu, RAW Development and an added ratio. Check the selected row and neighboring rows while scrolling. Keep the previous export separately.
