# Spell picture textures

Images the strike spells and weapon blows paint with. The comet, the lance,
the blast, the spray and the blows draw fine without them; the painted bolt needs all five `painted-*.png`, and plays as a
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

The weapon blows' atlases, both clamped (channels in
`scripts/_spell-fx-blow-shader.mjs`). The blows draw code-only marks when
either is missing:

| File | Slot | Red | Green | Blue |
|---|---|---|---|---|
| `marks-a.png` | `fxTex0` | burn figure A | burn figure B | impact cracks in stone |
| `marks-b.png` | `fxTex1` | blood spatter, root at the left | ring of dust, hollow middle | dry-brush smear, head at the right |

The blast and the spray (channels in `scripts/_spell-fx-area-shader.mjs`)
draw fire's billows, its scorch, its flame tongues and the dark's splash and
tendrils in code when either is missing; frost is all code:

| File | Slot | Wraps | Red | Green | Blue |
|---|---|---|---|---|---|
| `area-a.png` | `fxTex0` | clamped | branching burn figure | blast scorch | ink splash, hollow middle |
| `area-b.png` | `fxTex1` | repeats | flame tongues, tiling along x | shadow tendrils, root at the left | explosion billows, read mirrored |

The lightning comet and lance (`scripts/_spell-fx-lightning-shader.mjs`)
read `marks-a.png` (its two burn figures) and `marks-b.png` (the ring of
dust) in slots 0 and 1, and `area-a.png`'s burn in slot 2 when the marks
aren't there; without any of them the burn is drawn from forked strokes.

Rules live in `scripts/_spell-fx-textures.mjs`; the release zip carries this
folder.

The level 1 ability looks' atlas (clamped, slot `fxTex0`; channels in
`scripts/_spell-fx-level1-shader.mjs`). Each look draws a code-only stand-in
when it is missing:

| File | Slot | Red | Green | Blue |
|---|---|---|---|---|
| `level-one.png` | `fxTex0` | a sigil | a ring of thorns | a ring of iron shards |

The hero shapes' atlas (clamped, slot `fxTex1` of the level 1 looks, so those looks list `level-one.png` first; channels in
`scripts/_spell-fx-level1-shader.mjs`). The Ward's rune shell and bone cage and the Judgment's chain draw
plainer stand-ins in code when it is missing:

| File | Slot | Red | Green | Blue |
|---|---|---|---|---|
| `hero-shapes.png` | `fxTex1` | a ring of invented glyphs | curved bones for the cage | a heavy chain in a double loop |

Plain 512 by 512 RGB, one mask per channel, no alpha.

The moves' atlases (`scripts/move-fx.mjs`; repeat, used through PIXI with the other sheets). A move waits
900 ms for them and doesn't play without them:

| File | Red | Green | Blue |
|---|---|---|---|
| `moves-a.png` | a looming silhouette | reaching bone hands | a rose window |
| `moves-b.png` | a pool of slime | the same | the same |
| `moves-c.png` | empty | a gullet with teeth | creeping mould |
| `moves-d.png` | a black sun's corona | a slab of flagstones | a 4 by 4 sheet: an empty row, rats, then fly, hornet, hook, chain link, then fangs |
| `moves-e.png` | a wolf rearing up | a bat with its wings open | empty |

512 by 512, one mask per channel, no alpha.
