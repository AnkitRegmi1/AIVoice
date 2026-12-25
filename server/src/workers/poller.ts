/** Runs `work` every `intervalMs`, never twice at once. `work` returns true if more is already waiting. */
export function createPoller(work: () => Promise<boolean>, { intervalMs, onError }: { intervalMs: number; onError: (err: unknown) => void }) {
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> | null = null;
  let again = false;
  let stopped = true;

  async function drain() {
    let more: boolean;
    do more = await work(); while (more && !stopped);
  }

  function run() {
    if (running) {
      again = true;
      return;
    }
    clearTimeout(timer);
    running = drain().catch(onError).finally(() => {
      running = null;
      if (stopped) return;
      timer = setTimeout(run, again ? 0 : intervalMs);
      again = false;
    });
  }

  return {
    start() {
      stopped = false;
      run();
    },
    /** Run now instead of at the next interval. */
    nudge() {
      if (!stopped) run();
    },
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await running;
    },
  };
}
