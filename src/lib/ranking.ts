/**
 * Assigns standard competition ranks ("1, 1, 3") to an array already sorted
 * descending by score. Tied scores receive the same rank and skip subsequent
 * rank numbers accordingly.
 */
export function assignCompetitionRanks<T>(
  sortedItems: readonly T[],
  getScore: (item: T) => number
): Array<T & { rank: number }> {
  let prevScore: number | null = null;
  let currentRank = 0;

  return sortedItems.map((item, idx) => {
    const score = getScore(item);
    if (prevScore === null || score !== prevScore) {
      currentRank = idx + 1;
      prevScore = score;
    }
    return {
      ...item,
      rank: currentRank,
    };
  });
}

/**
 * Computes a single entry's standard competition rank (1 + number of strictly higher scores).
 */
export function computeCompetitionRank(
  scores: Iterable<number>,
  targetScore: number
): number {
  let higherCount = 0;
  for (const score of scores) {
    if (score > targetScore) {
      higherCount += 1;
    }
  }
  return higherCount + 1;
}
