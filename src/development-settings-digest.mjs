import { createHash } from 'node:crypto';

// Settings are JSON data. Sort object keys recursively so equivalent settings
// produce the same digest regardless of how they were loaded or constructed.
function canonical(value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (Array.isArray(value)) {
    const keys = Object.keys(value);
    if (keys.length !== value.length || keys.some((key, index) => key !== String(index))) throw new Error('设置包含不支持的数组');
    return value.map(canonical);
  }
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype)
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  throw new Error('设置包含不支持的数据');
}
export function stableSettingsDigest(settings) {
  return createHash('sha256').update(JSON.stringify(canonical(settings))).digest('hex');
}
