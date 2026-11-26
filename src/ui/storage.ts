/**
 * localStorage throws in private mode and when the quota is full. Every read
 * and write goes through here, so a failure is never fatal: the setting is
 * simply not remembered.
 */

export function readSetting(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeSetting(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Not remembered; the session still works.
  }
}
