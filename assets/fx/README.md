# Spell picture textures

Optional images the comet and lance spells can paint with. The spells draw
fine without them; a missing or broken file just means the code-only look.

- Path: `assets/fx/<effect>-<part>.webp`, for example `painted-fire-streak.webp`.
  Names are lowercase letters, digits and dashes; `.png` is also accepted.
- Content: a greyscale mask on black, or RGBA with straight (not
  premultiplied) alpha.
- Size: a power of two, 512 or 1024 on a side.
- Wrapping: every texture is sampled with REPEAT, so tiling ones can repeat;
  a shader that wants an edge clamps in code.
- A recipe lists up to 4 file names. They load once, on first use, and reach
  the shader as `fxTex0`..`fxTex3`, with `fxHas0`..`fxHas3` set to 1 when that
  picture is loaded and 0 when it is missing, failed or still loading.

Rules live in `scripts/_spell-fx-textures.mjs`; the release zip carries this
folder.
