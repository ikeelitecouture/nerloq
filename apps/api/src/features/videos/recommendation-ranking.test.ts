import { describe, expect, it } from "vitest";
import { selectDiverseFeed, shuffleFeed } from "./recommendation-ranking.js";

type Item = { id: string; creator: string; score: number; cohort: "priority" | "discovery" };
const make = (creator: string, cohort: Item["cohort"], count: number): Item[] =>
  Array.from({ length: count }, (_, index) => ({ id: `${creator}-${index}`, creator, cohort, score: 100 - index }));

describe("selectDiverseFeed", () => {
  it("mixes 60% followed/strong-interest videos with 40% discovery", () => {
    const candidates = [
      ...make("follow-a", "priority", 8),
      ...make("follow-b", "priority", 8),
      ...make("follow-c", "priority", 8),
      ...make("discover-a", "discovery", 8),
      ...make("discover-b", "discovery", 8),
    ];
    const result = selectDiverseFeed({
      candidates,
      limit: 10,
      creatorId: (item) => item.creator,
      score: (item) => item.score,
      priorityCreatorIds: new Set(["follow-a", "follow-b", "follow-c"]),
    });
    expect(result).toHaveLength(10);
    expect(result.filter((item) => item.cohort === "priority")).toHaveLength(6);
    expect(result.filter((item) => item.cohort === "discovery")).toHaveLength(4);
  });

  it("spreads priority videos across followed creators", () => {
    const candidates = [
      ...make("follow-a", "priority", 8),
      ...make("follow-b", "priority", 8),
      ...make("follow-c", "priority", 8),
      ...make("discover", "discovery", 8),
    ];
    const result = selectDiverseFeed({
      candidates,
      limit: 10,
      creatorId: (item) => item.creator,
      score: (item) => item.score,
      priorityCreatorIds: new Set(["follow-a", "follow-b", "follow-c"]),
    });
    const counts = new Map<string, number>();
    result.filter((item) => item.cohort === "priority").forEach((item) => counts.set(item.creator, (counts.get(item.creator) ?? 0) + 1));
    expect([...counts.values()].sort()).toEqual([2, 2, 2]);
  });

  it("fills the page from discovery when followed creators have too few videos", () => {
    const candidates = [...make("follow-a", "priority", 2), ...make("discover-a", "discovery", 8)];
    const result = selectDiverseFeed({
      candidates,
      limit: 10,
      creatorId: (item) => item.creator,
      score: (item) => item.score,
      priorityCreatorIds: new Set(["follow-a"]),
    });
    expect(result).toHaveLength(10);
    expect(result.filter((item) => item.cohort === "priority")).toHaveLength(2);
  });
});


describe("shuffleFeed", () => {
  it("changes the order without adding or removing feed items", () => {
    const items = ["a", "b", "c", "d"];
    const shuffled = shuffleFeed(items, () => 0);
    expect(shuffled).toHaveLength(items.length);
    expect([...shuffled].sort()).toEqual([...items].sort());
    expect(shuffled).not.toEqual(items);
  });
});
