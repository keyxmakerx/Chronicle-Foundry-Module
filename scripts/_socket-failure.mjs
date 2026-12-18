/**
 * Why the live connection won't open, told once. A browser hides the reason a
 * WebSocket was refused (no status, no body), so after a few failed opens in a
 * row the module asks Chronicle over plain HTTP with the Test connection check
 * and names the first thing that failed. When every HTTP step passes, the
 * socket itself is what's refused, most often a proxy that doesn't pass
 * WebSocket upgrades through. Pinned by `tools/test-socket-failure.mjs`.
 */

/** Failed opens in a row before the GM is told; a Chronicle restart takes a few. */
export const FAILS_BEFORE_REPORT = 4;

/** Counts failed opens and says when to report, once per failing streak. */
export class SocketFailureWatch {
  constructor(threshold = FAILS_BEFORE_REPORT) {
    this.threshold = threshold;
    this.fails = 0;
    this.reported = false;
  }

  /**
   * The socket opened. Returns whether a failure had been reported, so the
   * caller can say the connection is back.
   */
  opened() {
    const was = this.reported;
    this.fails = 0;
    this.reported = false;
    return was;
  }

  /** The socket closed without ever opening. Returns whether to report now. */
  failedBeforeOpen() {
    this.fails++;
    if (this.reported || this.fails < this.threshold) return false;
    this.reported = true;
    return true;
  }

  /** Settings changed or the GM disconnected: start counting afresh. */
  reset() {
    this.fails = 0;
    this.reported = false;
  }
}

/**
 * The step to name from a Test connection run: its first failure, or
 * `SocketRefused` when HTTP is fine and only the live connection fails.
 * @param {Array<{icon: string, code: string, data?: object}>} steps
 * @returns {{icon: string, code: string, data?: object}}
 */
export function socketFailureStep(steps) {
  const bad = Array.isArray(steps) ? steps.find((s) => s?.icon === 'xmark') : null;
  return bad ?? { icon: 'xmark', code: 'SocketRefused' };
}
