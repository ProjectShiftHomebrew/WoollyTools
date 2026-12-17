export function rankSwitchFiles(nodes, query, limit = 30) {
  const needle = String(query || "").trim().toLowerCase();
  if (!needle) return [];
  const terms = needle.split(/\s+/).filter(Boolean);
  return nodes
    .map((node) => {
      const name = String(node.name || "").toLowerCase();
      const path = String(node.path || "").toLowerCase();
      let score = 0;
      if (name === needle) score += 1000;
      if (name.startsWith(needle)) score += 500;
      if (path === needle) score += 400;
      if (path.startsWith(needle)) score += 250;
      if (name.includes(needle)) score += 160;
      if (path.includes(needle)) score += 100;
      for (const term of terms) {
        if (name.includes(term)) score += 25;
        else if (path.includes(term)) score += 12;
        else score -= 15;
      }
      return { node, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(0, limit))
    .map((item) => item.node);
}
