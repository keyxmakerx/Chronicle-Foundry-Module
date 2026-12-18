# Spell picture textures

Optional images the comet and lance spells can paint with. The spells draw
fine without them; a missing or broken file just means the code-only look.

- Path: `assets/fx/<effect>-<part>.webp`, for example `painted-fire-streak.webp`.
  Names are lowercase letters, digits and dashes; `.png` is also accepted.
- Content: a greyscale mask on black, or one mask per colour channel (a packed
  atlas). Packed files must be lossless (PNG or lossless WebP) with no alpha:
  lossy compression and alpha both bleed one channel into the next. Pictures
  reach the GPU unconverted and mipmapped.
- Size: a power of two, 512 or 1024 on a side.
- Wrapping: a plain name repeats, so tiling masks join up. An atlas whose
  cells must not wrap into each other is listed as `{ name, clamp: true }`.
- A recipe lists up to 4 file names. They load once, on first use, and reach
  the shader as `fxTex0`..`fxTex3`, with `fxHas0`..`fxHas3` set to 1 when that
  picture is loaded and 0 when it is missing, failed or still loading.

Rules live in `scripts/_spell-fx-textures.mjs`; the release zip carries this
folder.
