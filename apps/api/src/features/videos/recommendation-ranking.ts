/**
 * Selects a For You page with a deliberate mix of high-affinity creators and
 * discovery content. Each cohort is spread across creators before a creator
 * receives another slot, preventing one prolific account from taking over.
 */
export function selectDiverseFeed<T>(options: {
  candidates: readonly T[];
  limit: number;
  creatorId: (item: T) => string;
  score: (item: T) => number;
  priorityCreatorIds: ReadonlySet<string>;
  creatorAffinity?: ReadonlyMap<string, number>;
}): T[] {
  const { candidates, limit, creatorId, score, priorityCreatorIds, creatorAffinity = new Map() } = options;
  if (limit <= 0 || candidates.length === 0) return [];

  const sorted = [...candidates].sort((a, b) => score(b) - score(a));
  const priority = sorted.filter((item) => priorityCreatorIds.has(creatorId(item)));
  const discovery = sorted.filter((item) => !priorityCreatorIds.has(creatorId(item)));
  const targetPriority = Math.min(priority.length, Math.round(limit * 0.6));
  const targetDiscovery = Math.min(discovery.length, limit - targetPriority);
  const priorityShortfall = limit - targetPriority - targetDiscovery;
  const finalPriority = Math.min(priority.length, targetPriority + priorityShortfall);
  const finalDiscovery = Math.min(discovery.length, targetDiscovery + Math.max(0, priorityShortfall - (finalPriority - targetPriority)));

  const takeBalanced = (items: readonly T[], count: number): T[] => {
    const groups = new Map<string, T[]>();
    for (const item of items) {
      const key = creatorId(item);
      const group = groups.get(key) ?? [];
      group.push(item);
      groups.set(key, group);
    }
    const creatorOrder = [...groups.keys()].sort((a, b) =>
      (creatorAffinity.get(b) ?? 0) - (creatorAffinity.get(a) ?? 0) || a.localeCompare(b),
    );
    const selected: T[] = [];
    while (selected.length < count) {
      let added = false;
      for (const creator of creatorOrder) {
        const next = groups.get(creator)?.shift();
        if (!next) continue;
        selected.push(next);
        added = true;
        if (selected.length >= count) break;
      }
      if (!added) break;
    }
    return selected;
  };

  const priorityItems = takeBalanced(priority, finalPriority);
  const discoveryItems = takeBalanced(discovery, finalDiscovery);
  const selected: T[] = [];
  let p = 0;
  let d = 0;
  // A repeating 3:2 pattern gives 60% affinity and 40% discovery in a full
  // ten-item page while keeping the two cohorts interleaved.
  const pattern = ["priority", "discovery", "priority", "priority", "discovery"] as const;
  while (selected.length < limit && (p < priorityItems.length || d < discoveryItems.length)) {
    const preferred = pattern[selected.length % pattern.length];
    if (preferred === "priority" && p < priorityItems.length) selected.push(priorityItems[p++]!);
    else if (preferred === "discovery" && d < discoveryItems.length) selected.push(discoveryItems[d++]!);
    else if (p < priorityItems.length) selected.push(priorityItems[p++]!);
    else if (d < discoveryItems.length) selected.push(discoveryItems[d++]!);
  }
  return selected;
}


/** Randomizes the order of an already-ranked, creator-balanced page without
 * changing its selected videos or the priority/discovery ratio. */
export function shuffleFeed<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const shuffled = [...items];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const target = Math.min(index, Math.max(0, Math.floor(random() * (index + 1))));
    const current = shuffled[index]!;
    shuffled[index] = shuffled[target]!;
    shuffled[target] = current;
  }
  return shuffled;
}
