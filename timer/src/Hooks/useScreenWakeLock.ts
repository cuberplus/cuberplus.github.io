import { useEffect } from 'react';

export function useScreenWakeLock() {
  useEffect(() => {
    if (!navigator.wakeLock) return;

    let lock: WakeLockSentinel | null = null;
    let pending = false;
    let disposed = false;
    const release = (sentinel: WakeLockSentinel) => { void sentinel.release().catch(error => console.warn('Could not release the screen wake lock.', error)); };

    async function acquire() {
      if (disposed || pending || lock || document.visibilityState !== 'visible') return;
      pending = true;
      try {
        const sentinel = await navigator.wakeLock.request('screen');
        if (disposed || document.visibilityState !== 'visible') {
          release(sentinel);
          return;
        }
        if (!sentinel.released) {
          lock = sentinel;
          sentinel.addEventListener('release', () => {
            if (lock !== sentinel) return;
            lock = null;
            void acquire();
          }, { once: true });
        }
      } catch (error) {
        console.warn('Screen wake lock unavailable; the browser or power-saving settings may allow the screen to sleep.', error);
      } finally {
        pending = false;
      }
    }

    function visibilityChanged() {
      if (document.visibilityState === 'visible') void acquire();
      else if (lock) {
        const sentinel = lock;
        lock = null;
        release(sentinel);
      }
    }

    void acquire();
    document.addEventListener('visibilitychange', visibilityChanged);
    document.addEventListener('pointerdown', acquire);
    document.addEventListener('keydown', acquire);
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', visibilityChanged);
      document.removeEventListener('pointerdown', acquire);
      document.removeEventListener('keydown', acquire);
      if (lock) release(lock);
    };
  }, []);
}
