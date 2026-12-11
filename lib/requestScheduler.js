// Added 2026-12-07. GPL-2.0; see LICENSE.
// One request at a time per server, with shared cooldown and read-only retries.
export function createRequestScheduler({ now = Date.now, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), gapMs = 250 } = {}) {
  let tail = Promise.resolve();
  let nextStart = 0;
  return {
    run(job, { retrySafe = false } = {}) {
      const result = tail.then(async () => {
        try {
          for (let attempt = 0; ; attempt++) {
            const delay = Math.max(0, nextStart - now());
            if (delay > 30000) throw Object.assign(new Error("Odoo is limiting API requests. Wait before rechecking status."), { status: 429, retryAfterMs: delay, requestNotSent: true });
            if (delay) await sleep(delay);
            try { return await job(); }
            catch (error) {
              if (error.status !== 429) throw error;
              const cooldown = Math.max(1000, error.retryAfterMs || 1000 * 2 ** attempt);
              nextStart = Math.max(nextStart, now() + cooldown);
              // Long server cooldowns are reported rather than holding a UI indefinitely.
              if (!retrySafe || attempt >= 2 || cooldown > 30000) throw error;
            }
          }
        } finally { nextStart = Math.max(nextStart, now() + gapMs); }
      });
      tail = result.catch(() => {});
      return result;
    },
  };
}
