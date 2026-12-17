export interface DocKindCount {
  kind: string;
  count: number;
}

export function filterDocsBySearch<
  T extends { path: string; title: string; excerpt: string },
>(docs: T[], docSearch: string): T[] {
  const q = docSearch.trim().toLowerCase();
  if (!q) return docs;
  return docs.filter(
    (doc) =>
      doc.path.toLowerCase().includes(q) ||
      doc.title.toLowerCase().includes(q) ||
      doc.excerpt.toLowerCase().includes(q)
  );
}

export function computeFilteredDocKindStats<T extends { kind: string }>(
  allDocs: T[],
  searchMatchedDocs: T[]
): DocKindCount[] {
  const baselineCounts = new Map<string, number>();
  for (const doc of allDocs) {
    baselineCounts.set(doc.kind, (baselineCounts.get(doc.kind) || 0) + 1);
  }
  const matchedCounts = new Map<string, number>();
  for (const doc of searchMatchedDocs) {
    matchedCounts.set(doc.kind, (matchedCounts.get(doc.kind) || 0) + 1);
  }
  return Array.from(baselineCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([kind]) => ({
      kind,
      count: matchedCounts.get(kind) || 0,
    }));
}
