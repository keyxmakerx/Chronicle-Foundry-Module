# Spell picture textures

Images the strike spells paint with. The comet and the lance draw fine
without them; the painted bolt needs all five `painted-*.png`, and plays as a
comet when any of them is missing, broken or not loaded yet.

- Path: `assets/fx/<effect>-<part>.png`, for example `painted-a.png`.
  Names are lowercase letters, digits and dashes; `.webp` is also accepted.
- Content: a greyscale mask on black, or one mask per colour channel (a packed
  atlas). Packed files must be lossless (PNG or lossless WebP) with no alpha:
  lossy compression and alpha both bleed one channel into the next. Pictures
  reach the GPU unconverted and mipmapped.
- Size: a power of two, 512 or 1024 on a side.
- Wrapping: a plain name repeats, so tiling masks join up. An atlas whose
  cells must not wrap into each other is listed as `{ name, clamp: true }`.
- A recipe lists up to 6 file names. They load once, on first use, and reach
  the shader as `fxTex0`..`fxTex5`, with `fxHas0`..`fxHas5` set to 1 when that
  picture is loaded and 0 when it is missing, failed or still loading.

The painted bolt's atlases (slots in order; the channel layout is in
`scripts/_spell-fx-painted-shader.mjs`):

| File | Slot | Wraps | Holds |
|---|---|---|---|
| `painted-a.png` | `fxTex0` | repeats | cracks, erosion noise, smoke puffs |
| `painted-b.png` | `fxTex1` | clamped | ember sheet, trail streak, fire cores |
| `painted-c.png` | `fxTex2` | repeats | rime, ice shard sheet, ice burst |
| `painted-d.png` | `fxTex3` | clamped | ice lance and ink whips, mist and ink puffs |
| `painted-e.png` | `fxTex4` | clamped | dark orb, ink splatter, runes |

They are painted greyscale pictures made with an image AI from written
prompts, packed one picture per channel.

Rules live in `scripts/_spell-fx-textures.mjs`; the release zip carries this
folder.
