export type TaskPriority = 'user-blocking' | 'user-visible' | 'background';

interface SchedulerLike {
  yield?: () => Promise<void>;
  postTask?: <T>(
    callback: () => T | Promise<T>,
    options?: { priority?: TaskPriority; signal?: AbortSignal },
  ) => Promise<T>;
}

function getScheduler(): SchedulerLike | undefined {
  return (globalThis as unknown as { scheduler?: SchedulerLike }).scheduler;
}

/**
 * Yield control to the main thread so pending user input and paint frames are not blocked.
 * Prefers `scheduler.yield()` when available, falling back to a macrotask timer.
 */
export function yieldToMain(): Promise<void> {
  const sched = getScheduler();
  if (sched && typeof sched.yield === 'function') {
    return sched.yield();
  }
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/**
 * Schedule work by priority via `scheduler.postTask()` with a clean `setTimeout` fallback
 * that honors AbortSignal cancellation.
 */
export function scheduleTask<T>(
  callback: () => T | Promise<T>,
  priority: TaskPriority = 'user-visible',
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('任务已取消', 'AbortError'));
  }

  const sched = getScheduler();
  if (sched && typeof sched.postTask === 'function') {
    return sched.postTask(callback, { priority, signal });
  }

  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(async () => {
      if (signal?.aborted) {
        reject(new DOMException('任务已取消', 'AbortError'));
        return;
      }
      try {
        resolve(await callback());
      } catch (err) {
        reject(err);
      }
    }, 0);

    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new DOMException('任务已取消', 'AbortError'));
      },
      { once: true },
    );
  });
}
