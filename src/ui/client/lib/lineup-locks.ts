// Local, account-and-role-scoped recommendation preference. No game settings are changed.
const prefix = "cw-lineup-locks-v1:";
const eventName = "cw:lineup-locks-changed";
const temporary = new Map<string, string[]>();

function keyFor(account: string, roleKey: string) {
  return `${prefix}${JSON.stringify([account, roleKey])}`;
}
function valid(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= 20 &&
    value.every(
      (id) => typeof id === "string" && !!id.trim() && id.length <= 128,
    ) &&
    new Set(value).size === value.length
  );
}
export function readLineupLocks(account: string, roleKey: string): string[] {
  if (!account || !roleKey) return [];
  const key = keyFor(account, roleKey),
    fallback = temporary.get(key);
  if (fallback) return [...fallback];
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return valid(value) ? [...value].sort() : [];
  } catch {
    return [];
  }
}
export function writeLineupLocks(
  account: string,
  roleKey: string,
  ids: string[],
) {
  if (!account || !roleKey || !valid(ids)) return;
  const key = keyFor(account, roleKey),
    normalized = [...ids].sort();
  try {
    localStorage.setItem(key, JSON.stringify(normalized));
    temporary.delete(key);
  } catch {
    temporary.set(key, normalized);
  }
  window.dispatchEvent(
    new CustomEvent(eventName, { detail: { account, roleKey } }),
  );
}
export function subscribeLineupLocks(account: string, callback: () => void) {
  const local = (event: Event) => {
    if (
      (event as CustomEvent<{ account?: string }>).detail?.account === account
    )
      callback();
  };
  const changed = (event: StorageEvent) => {
    if (!event.key?.startsWith(prefix)) return;
    try {
      const tuple: unknown = JSON.parse(event.key.slice(prefix.length));
      if (Array.isArray(tuple) && tuple.length === 2 && tuple[0] === account) {
        temporary.delete(event.key);
        callback();
      }
    } catch {
      /* Ignore unrelated storage. */
    }
  };
  window.addEventListener(eventName, local);
  window.addEventListener("storage", changed);
  return () => {
    window.removeEventListener(eventName, local);
    window.removeEventListener("storage", changed);
  };
}
