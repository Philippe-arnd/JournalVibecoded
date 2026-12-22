// Work that must survive a reload we trigger ourselves: saves, and recordings being uploaded or
// transcribed after their card was closed.
const pending = new Set();

export function trackWork(promise) {
  pending.add(promise);
  const forget = () => pending.delete(promise);
  promise.then(forget, forget);
  return promise;
}

// Resolves once nothing is left, including what the finished work started (transcript -> save).
export async function settleWork() {
  while (pending.size > 0) await Promise.allSettled([...pending]);
}
