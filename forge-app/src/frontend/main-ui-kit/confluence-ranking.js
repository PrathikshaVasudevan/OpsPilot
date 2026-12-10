export const deduplicateTermCombinations = (combinations) => {
  const unique = new Map();

  for (const combination of combinations) {
    if (!Array.isArray(combination.terms)) {
      continue;
    }

    const terms = Array.from(new Set(combination.terms)).sort();
    if (terms.length !== 2) {
      continue;
    }

    const key = JSON.stringify(terms);
    const existing = unique.get(key);
    if (!existing || combination.weight > existing.weight) {
      unique.set(key, { ...combination, terms });
    }
  }

  return Array.from(unique.values());
};

export const scoreCombinationMatches = (
  combinations,
  includesTitleTerm,
  includesBodyTerm,
  isMeaningfulCombination = () => true
) => {
  const matches = [];
  const genericMatches = [];
  let score = 0;

  for (const combination of deduplicateTermCombinations(combinations)) {
    const titleHasAll = combination.terms.every(includesTitleTerm);
    const bodyHasAll = combination.terms.every(includesBodyTerm);

    if (titleHasAll) {
      const match = { terms: combination.terms, location: 'title' };
      if (isMeaningfulCombination(combination.terms, match.location)) {
        matches.push(match);
        score += 8;
      } else {
        genericMatches.push(match);
      }
    } else if (bodyHasAll) {
      const match = { terms: combination.terms, location: 'body' };
      if (isMeaningfulCombination(combination.terms, match.location)) {
        matches.push(match);
        score += 5;
      } else {
        genericMatches.push(match);
      }
    } else if (
      combination.terms.some(includesTitleTerm) &&
      combination.terms.some(includesBodyTerm)
    ) {
      const match = {
        terms: combination.terms,
        location: 'title and body',
      };
      if (isMeaningfulCombination(combination.terms, match.location)) {
        matches.push(match);
        score += 3;
      } else {
        genericMatches.push(match);
      }
    }
  }

  return { matches, genericMatches, score };
};
