/**
 * Draws a comet or a lance (_spell-fx-strike-shader.mjs) through Chronicle's
 * effects engine: one picture pass, one pass of instanced sprites for embers,
 * smoke and chips laid over it, the dark lance's hole kept black against its
 * own glow, then the engine's finish with the alpha kept, so the board shows
 * through. Nothing here knows Foundry: spell-fx.mjs places it on the board,
 * and tools/render-spell-fx.mjs draws it the same way in a headless browser.
 */

import { NOISE_BAKE, VOID_CUT, VOID_FIX, strikeShaders } from './_spell-fx-strike-shader.mjs';

/** The finish the approved page used, less its vignette, grain and fringe, which belong to a framed picture. */
const FINISH = { alpha: true, bloom: 0.085, vig: 0, grain: 0, fringe: 0 };

export default class SpellStrike {
  /**
   * @param {object} fx  an FX engine on the canvas the spell is drawn to
   * @param {string} NOISE  the engine's noise functions (FX.NOISE)
   */
  constructor(fx, NOISE) {
    this.fx = fx;
    this.NOISE = NOISE;
    this.progs = {};
    this.nz = null;
    this.spare = null;
  }

  /** Build a look's programs now, so the first frame of a cast doesn't stall on them. */
  prepare(look) {
    const fx = this.fx;
    if (!this.nz) {
      this.nz = fx.target(512, 512, { bytes: true, repeat: true });
      fx.draw(fx.prog(this.NOISE + NOISE_BAKE), this.nz, {});
    }
    if (!this.progs[look]) {
      const s = strikeShaders(look, this.NOISE);
      this.progs[look] = { scene: fx.prog(s.scene), parts: fx.prog(s.partFS, s.partVS), count: s.count };
    }
    return this.progs[look];
  }

  /**
   * One frame into `hdr`, then finished onto the canvas.
   * @param {'comet'|'lance'} look
   * @param {object} u  the frame's uniforms: strikeFrame's, plus t, rt, seed, el and res
   * @param {{w: number, h: number}} hdr  a float target the canvas's size
   */
  draw(look, u, hdr) {
    const fx = this.fx, gl = fx.gl, pr = this.prepare(look);
    const uniforms = { ...u, nz: this.nz };
    fx.draw(pr.scene, hdr, uniforms);
    fx.use(pr.parts, hdr, uniforms);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    // Alpha takes the larger of the two, so a sprite never wears away the mark above 1 that keeps a hole black.
    gl.blendEquationSeparate(gl.FUNC_ADD, gl.MAX);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, pr.count);
    gl.blendEquation(gl.FUNC_ADD);
    gl.disable(gl.BLEND);
    if (look === 'lance' && u.el === 2) this.keepHoleBlack(hdr);
    fx.finish(hdr, { ...FINISH, t: u.rt });
  }

  /** The dark lance's hole: take out the glow its bright rim would bloom into it. */
  keepHoleBlack(hdr) {
    const fx = this.fx;
    if (!this.cut) { this.cut = fx.prog(VOID_CUT); this.fix = fx.prog(VOID_FIX); }
    if (!this.spare || this.spare.w !== hdr.w || this.spare.h !== hdr.h) {
      this.freeSpare();
      this.spare = fx.target(hdr.w, hdr.h);
    }
    fx.draw(this.cut, this.spare, { s: hdr });
    fx.draw(this.fix, hdr, { s: this.spare, b: fx.bloom(this.spare), bloom: FINISH.bloom });
  }

  freeSpare() {
    if (!this.spare) return;
    this.fx.gl.deleteTexture(this.spare.tex);
    this.fx.gl.deleteFramebuffer(this.spare.fbo);
    this.spare = null;
  }

  /** Let go of what this made; the context itself belongs to the caller. */
  free() {
    const gl = this.fx.gl;
    this.freeSpare();
    if (this.nz) { gl.deleteTexture(this.nz.tex); gl.deleteFramebuffer(this.nz.fbo); this.nz = null; }
    for (const p of Object.values(this.progs)) { gl.deleteProgram(p.scene.p); gl.deleteProgram(p.parts.p); }
    this.progs = {};
  }
}
