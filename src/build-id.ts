export function matchBuildIds(idOrPrefix: string, ids: string[]): string[] {
  const needle = idOrPrefix.trim();
  if (!needle) return [];
  return ids.filter((id) => id === needle || id.startsWith(needle));
}
