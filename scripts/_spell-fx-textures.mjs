/**
 * Picture textures for the strike spells: which files a recipe may name, where
 * they live, and the has-flags the shaders read. Pure, so the rules are tested
 * without a browser; spell-fx-strike.mjs does the loading.
 */

import { MODULE_ID } from './constants.mjs';

/** Sampler slots a recipe can fill: fxTex0..fxTex3 with fxHas0..fxHas3. */
export const MAX_TEXTURE_PARTS = 4;

/** Folder inside the module that holds the pictures. */
export const TEXTURE_DIR = 'assets/fx';

// Lowercase words joined by dashes, so a recipe can't reach outside the folder.
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*\.(?:webp|png)$/;

/** Whether a recipe's part name is allowed: a plain file name ending .webp or .png. */
export function validTextureName(name) {
  return typeof name === 'string' && name.length <= 64 && NAME.test(name);
}

/** The module's URL for a texture file. */
export function textureUrl(name, moduleId = MODULE_ID) {
  return `modules/${moduleId}/${TEXTURE_DIR}/${name}`;
}

/**
 * The slots a recipe declares: one entry per slot, 0 to 3, with a URL where the
 * name is allowed and null where it isn't (that slot stays has=0). A part is a
 * file name, or {name, clamp: true} for an atlas whose cells must not wrap into
 * each other; plain names repeat, so tiling masks join up. Names past the
 * fourth are ignored.
 * @param {unknown} names  the recipe's list of parts
 * @returns {Array<{name: string, url: string, repeat: boolean}|null>}
 */
export function texturePaths(names, moduleId = MODULE_ID) {
  if (!Array.isArray(names)) return [];
  return names.slice(0, MAX_TEXTURE_PARTS).map((n) => {
    const name = typeof n === 'string' ? n : n?.name;
    if (!validTextureName(name)) return null;
    return { name, url: textureUrl(name, moduleId), repeat: !(typeof n === 'object' && n?.clamp === true) };
  });
}

/** fxHas0..fxHas3: 1 for a slot whose texture is loaded, 0 for a missing, failed or unloaded one. */
export function textureFlags(loaded) {
  const out = {};
  for (let i = 0; i < MAX_TEXTURE_PARTS; i++) out[`fxHas${i}`] = loaded?.[i] ? 1 : 0;
  return out;
}

/** The uniform declarations every strike shader carries. */
export const TEXTURE_UNIFORMS = 'uniform sampler2D fxTex0,fxTex1,fxTex2,fxTex3;uniform float fxHas0,fxHas1,fxHas2,fxHas3;';
