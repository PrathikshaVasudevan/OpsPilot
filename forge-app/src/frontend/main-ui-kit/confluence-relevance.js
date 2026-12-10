import { scoreCombinationMatches } from './confluence-ranking.js';

export const MIN_RELEVANCE_SCORE = 10;

const GENERIC_EVIDENCE_TERMS = new Set([
  'api',
  'error',
  'errors',
  'failure',
  'failures',
  'http',
  'request',
  'requests',
  'response',
  'responses',
  'server',
  'status',
  'test',
  'tests',
  'some',
  'failing',
  'deploy',
  'deployed',
  'deployment',
  'deployments',
]);

const DOMAIN_CONCEPTS = [
  {
    label: 'payment/billing',
    terms: [
      'payment',
      'payments',
      'billing',
      'bill',
      'transaction',
      'transactions',
      'gateway',
      'checkout',
      'merchant',
      'invoice',
    ],
  },
];

const OPERATIONAL_CONTEXT_TERMS = new Set([
  'deploy',
  'deployed',
  'deployment',
  'deployments',
  'rollback',
  'rollbacks',
  'log',
  'logs',
  'logging',
  'trace',
  'traces',
  'tracing',
  'troubleshoot',
  'troubleshooting',
  'investigate',
  'investigation',
  'diagnose',
  'diagnosis',
  'diagnostic',
  'diagnostics',
  'debug',
  'regression',
  'monitor',
  'monitoring',
  'outage',
  'outages',
  'recovery',
  'runbook',
  'mitigation',
  'restore',
]);

const ACTIONABLE_CONTEXT_TERMS = new Set([
  'rollback',
  'rollbacks',
  'log',
  'logs',
  'logging',
  'trace',
  'traces',
  'tracing',
  'troubleshoot',
  'troubleshooting',
  'investigate',
  'investigation',
  'diagnose',
  'diagnosis',
  'diagnostic',
  'diagnostics',
  'debug',
  'regression',
  'runbook',
  'mitigation',
  'restore',
]);

const DOMAIN_RUNBOOK_SIGNAL_TERMS = new Set([
  'debug',
  'diagnose',
  'diagnosis',
  'diagnostic',
  'diagnostics',
  'investigate',
  'investigation',
  'runbook',
  'troubleshoot',
  'troubleshooting',
]);

const DOMAIN_CORROBORATING_CONTEXT_TERMS = new Set([
  'deploy',
  'deployed',
  'deployment',
  'deployments',
  'fail',
  'failed',
  'failing',
  'failure',
  'failures',
  'investigate',
  'investigation',
  'investigating',
  'log',
  'logs',
  'logging',
  'regression',
]);

const TECHNICAL_COMBINATION_TERMS = new Set([
  'api',
  'http',
  'gateway',
  'service',
]);

const TECHNICAL_TITLE_TERMS = new Set(['api', 'http', 'gateway', 'service']);
const TECHNICAL_INVESTIGATION_ACTIONS = new Set([
  'capture',
  'check',
  'compare',
  'correlate',
  'examine',
  'inspect',
  'investigate',
  'measure',
  'review',
  'validate',
  'verify',
]);
const AUTHENTICATION_INVESTIGATION_TARGETS = [
  'auth configuration',
  'auth keys',
  'auth secrets',
  'auth settings',
  'authentication configuration',
  'authentication keys',
  'authentication secrets',
  'authentication settings',
  'client secrets',
  'credential validation',
  'credential verification',
  'credentials',
  'identity provider configuration',
  'identity provider settings',
  'login errors',
  'login failures',
  'signing keys',
  'signing secrets',
  'token audience',
  'token claims',
  'token expiration',
  'token expiry',
  'token issuer',
  'token signature',
  'token validation configuration',
  'token validation settings',
];
const TECHNICAL_INVESTIGATION_TARGETS = [
  'connection pools',
  'dependencies',
  'downstream',
  'latency',
  'request ids',
  'response headers',
  'retries',
  'retry policies',
  'stack traces',
  'timeouts',
  'trace ids',
  'upstream',
  ...AUTHENTICATION_INVESTIGATION_TARGETS,
];

const TOPIC_MISMATCH_PATTERNS = [
  { label: 'HR', pattern: /\bhr\b/ },
  { label: 'human resources', pattern: /\bhuman resources\b/ },
  { label: 'benefits', pattern: /\bbenefits?\b/ },
  { label: 'perks', pattern: /\bperks?\b/ },
  { label: '401k', pattern: /\b401\s*k\b/ },
  { label: 'payroll', pattern: /\bpayroll\b/ },
  { label: 'salary', pattern: /\bsalaries?\b/ },
  { label: 'stock', pattern: /\bstocks?\b/ },
  { label: 'equity', pattern: /\bequity\b/ },
  { label: 'compensation', pattern: /\bcompensation\b/ },
  { label: 'retirement', pattern: /\bretirement\b/ },
];

const normalizeForMatching = (value) =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const includesMatch = (normalizedText, value) =>
  ` ${normalizedText} `.includes(` ${normalizeForMatching(value)} `);

const isErrorCode = (term) => /^[45]\d\d$/.test(term);

const getTopicMismatchTerms = (normalizedTitle, signals) => {
  const queryText = signals.terms.map((term) => term.term).join(' ');
  const queryTitleTopics = TOPIC_MISMATCH_PATTERNS.filter(({ pattern }) =>
    pattern.test(queryText)
  );

  if (queryTitleTopics.length) {
    return [];
  }

  return TOPIC_MISMATCH_PATTERNS.filter(({ pattern }) =>
    pattern.test(normalizedTitle)
  ).map(({ label }) => label);
};

const getDomainMatches = (normalizedTitle, normalizedBody, signals) =>
  DOMAIN_CONCEPTS.flatMap((concept) => {
    const incidentMentionsDomain = signals.terms.some(({ term }) =>
      concept.terms.includes(term)
    );
    if (!incidentMentionsDomain) {
      return [];
    }

    const titleTerms = concept.terms.filter((term) =>
      includesMatch(normalizedTitle, term)
    );
    const bodyTerms = concept.terms.filter((term) =>
      includesMatch(normalizedBody, term)
    );
    if (!titleTerms.length && !bodyTerms.length) {
      return [];
    }

    return [{
      concept: concept.label,
      titleTerms,
      bodyTerms,
    }];
  });

const getContextMatches = (terms, normalizedTitle, normalizedBody) =>
  Array.from(terms).flatMap((term) => {
    const locations = [];
    if (includesMatch(normalizedTitle, term)) {
      locations.push('title');
    }
    if (includesMatch(normalizedBody, term)) {
      locations.push('body');
    }
    return locations.length ? [{ term, locations }] : [];
  });

const getOperationalContextMatches = (normalizedTitle, normalizedBody) =>
  getContextMatches(
    OPERATIONAL_CONTEXT_TERMS,
    normalizedTitle,
    normalizedBody
  );

const getErrorCodeMatches = (normalizedTitle, normalizedBody, signals) =>
  signals.terms
    .filter(({ term }) => isErrorCode(term))
    .flatMap(({ term }) => {
      const family = `${term[0]}xx`;
      const locations = [];
      if (
        includesMatch(normalizedTitle, term) ||
        includesMatch(normalizedTitle, family)
      ) {
        locations.push('title');
      }
      if (
        includesMatch(normalizedBody, term) ||
        includesMatch(normalizedBody, family)
      ) {
        locations.push('body');
      }
      return locations.length ? [{ code: term, matchedAs: locations }] : [];
    });

const getApiMatches = (normalizedTitle, normalizedBody, signals) => {
  if (!signals.terms.some(({ term }) => term === 'api')) {
    return [];
  }

  const locations = [];
  if (includesMatch(normalizedTitle, 'api')) {
    locations.push('title');
  }
  if (includesMatch(normalizedBody, 'api')) {
    locations.push('body');
  }
  return locations;
};

const getMeaningfulTechnicalTitleMatches = (
  normalizedTitle,
  errorCodeMatches,
  technicalPhraseMatches
) => {
  const titleTechnicalTerms = Array.from(TECHNICAL_TITLE_TERMS).filter(
    (term) => includesMatch(normalizedTitle, term)
  );
  const titleErrorCodes = errorCodeMatches.filter(({ matchedAs }) =>
    matchedAs.includes('title')
  );
  const titleTechnicalPhrases = technicalPhraseMatches.filter(
    ({ location }) => location === 'title'
  );

  if (
    (!titleTechnicalTerms.length || !titleErrorCodes.length) &&
    !titleTechnicalPhrases.length
  ) {
    return [];
  }

  const matches = titleTechnicalTerms.flatMap((term) =>
    titleErrorCodes.map(({ code }) => {
      const family = `${code[0]}xx`;
      return `${term} + ${
        includesMatch(normalizedTitle, family) ? family : code
      }`;
    })
  );
  return Array.from(
    new Set([
      ...matches,
      ...titleTechnicalPhrases.map(({ phrase }) => phrase),
    ])
  );
};

const getSubstantiveTechnicalContextMatches = (normalizedBody) => {
  const words = normalizedBody.split(' ');
  const matches = [];

  for (const target of TECHNICAL_INVESTIGATION_TARGETS) {
    const targetWords = target.split(' ');
    for (
      let targetIndex = 0;
      targetIndex <= words.length - targetWords.length;
      targetIndex += 1
    ) {
      if (
        !targetWords.every(
          (word, index) => words[targetIndex + index] === word
        )
      ) {
        continue;
      }

      const firstActionIndex = Math.max(0, targetIndex - 7);
      const lastActionIndex = Math.min(
        words.length - 1,
        targetIndex + targetWords.length + 6
      );
      for (
        let actionIndex = firstActionIndex;
        actionIndex <= lastActionIndex;
        actionIndex += 1
      ) {
        const action = words[actionIndex];
        if (TECHNICAL_INVESTIGATION_ACTIONS.has(action)) {
          matches.push({ action, target });
        }
      }
    }
  }

  return Array.from(
    new Map(
      matches.map((match) => [
        `${match.action}:${match.target}`,
        match,
      ])
    ).values()
  );
};

const isSpecificTechnicalPhrase = (phrase, signals) => {
  const terms = phrase.phrase.split(' ');
  const hasDomainConcept = DOMAIN_CONCEPTS.some(
    (concept) =>
      signals.terms.some(({ term }) => concept.terms.includes(term)) &&
      terms.some((term) => concept.terms.includes(term))
  );
  const hasProtocol = terms.some((term) =>
    ['api', 'http', 'gateway'].includes(term)
  );
  const hasOperationalTerm = terms.some((term) =>
    OPERATIONAL_CONTEXT_TERMS.has(term)
  );
  const hasHttpErrorCode =
    terms.includes('http') && terms.some(isErrorCode);

  return (
    hasHttpErrorCode ||
    (hasDomainConcept && (hasProtocol || hasOperationalTerm))
  );
};

const isMeaningfulCombination = (terms) => {
  const hasDomainConcept = terms.some((term) =>
    DOMAIN_CONCEPTS.some((concept) => concept.terms.includes(term))
  );
  const operationalTerms = terms.filter((term) =>
    OPERATIONAL_CONTEXT_TERMS.has(term)
  );
  const hasTechnicalTerm = terms.some((term) =>
    TECHNICAL_COMBINATION_TERMS.has(term)
  );
  const hasErrorCode = terms.some(isErrorCode);
  const hasHttpErrorCode =
    terms.includes('http') && hasErrorCode;

  return (
    hasHttpErrorCode ||
    (hasDomainConcept && (hasTechnicalTerm || operationalTerms.length > 0 || hasErrorCode)) ||
    operationalTerms.length === 2
  );
};

export const scoreConfluencePage = (page, signals, bodyText) => {
  const normalizedTitle = normalizeForMatching(page.title);
  const normalizedBody = normalizeForMatching(bodyText || '');
  const titleMatches = [];
  const bodyMatches = [];
  const genericTermMatches = [];
  let score = 0;

  for (const signal of signals.terms) {
    if (includesMatch(normalizedTitle, signal.term)) {
      titleMatches.push(signal.term);
      score += signal.weight * 2.5;
      if (GENERIC_EVIDENCE_TERMS.has(signal.term) || isErrorCode(signal.term)) {
        genericTermMatches.push({ term: signal.term, location: 'title' });
      }
    }
    if (includesMatch(normalizedBody, signal.term)) {
      bodyMatches.push(signal.term);
      score += signal.weight * 0.75;
      if (GENERIC_EVIDENCE_TERMS.has(signal.term) || isErrorCode(signal.term)) {
        genericTermMatches.push({ term: signal.term, location: 'body' });
      }
    }
  }

  const phraseMatches = [];
  for (const phrase of signals.phrases) {
    if (includesMatch(normalizedTitle, phrase.phrase)) {
      phraseMatches.push({ phrase: phrase.phrase, location: 'title' });
      score += phrase.weight * 1.1;
    } else if (includesMatch(normalizedBody, phrase.phrase)) {
      phraseMatches.push({ phrase: phrase.phrase, location: 'body' });
      score += phrase.weight * 0.6;
    }
  }

  const combinationScoring = scoreCombinationMatches(
    signals.combinations,
    (term) => includesMatch(normalizedTitle, term),
    (term) => includesMatch(normalizedBody, term),
    isMeaningfulCombination
  );
  score += combinationScoring.score;

  const topicMismatches = getTopicMismatchTerms(normalizedTitle, signals);
  if (topicMismatches.length) {
    score -= 20;
  }

  const distinctTitleMatches = Array.from(new Set(titleMatches));
  const distinctBodyMatches = Array.from(new Set(bodyMatches));
  const domainMatches = getDomainMatches(
    normalizedTitle,
    normalizedBody,
    signals
  );
  const operationalContextMatches = getOperationalContextMatches(
    normalizedTitle,
    normalizedBody
  );
  const domainRunbookSignals = getContextMatches(
    DOMAIN_RUNBOOK_SIGNAL_TERMS,
    normalizedTitle,
    normalizedBody
  );
  const corroboratingContextMatches = getContextMatches(
    DOMAIN_CORROBORATING_CONTEXT_TERMS,
    normalizedTitle,
    normalizedBody
  );
  const actionableContextMatches = operationalContextMatches.filter(
    ({ term }) => ACTIONABLE_CONTEXT_TERMS.has(term)
  );
  const errorCodeMatches = getErrorCodeMatches(
    normalizedTitle,
    normalizedBody,
    signals
  );
  const apiMatches = getApiMatches(
    normalizedTitle,
    normalizedBody,
    signals
  );
  const technicalPhraseMatches = phraseMatches.filter((match) =>
    isSpecificTechnicalPhrase(match, signals)
  );
  const meaningfulTechnicalTitleMatches = getMeaningfulTechnicalTitleMatches(
    normalizedTitle,
    errorCodeMatches,
    technicalPhraseMatches
  );
  const substantiveTechnicalContextMatches =
    getSubstantiveTechnicalContextMatches(normalizedBody);
  const hasIncidentTechnicalEvidence =
    errorCodeMatches.length > 0 || technicalPhraseMatches.length > 0;
  const domainRunbookQualified =
    domainMatches.length > 0 &&
    hasIncidentTechnicalEvidence &&
    domainRunbookSignals.length > 0 &&
    corroboratingContextMatches.length > 0;
  const technicalRunbookQualified =
    meaningfulTechnicalTitleMatches.length > 0 &&
    errorCodeMatches.length > 0 &&
    substantiveTechnicalContextMatches.length > 0;

  const evidenceRules = [];
  if (domainRunbookQualified) {
    evidenceRules.push('domain-specific runbook');
  }
  if (technicalRunbookQualified) {
    evidenceRules.push('general technical runbook');
  }

  const accepted =
    score >= MIN_RELEVANCE_SCORE && evidenceRules.length > 0;
  const reasons = [];

  if (distinctTitleMatches.length) {
    reasons.push(`Title matches: ${distinctTitleMatches.join(', ')}`);
  }
  if (distinctBodyMatches.length) {
    reasons.push(`Content matches: ${distinctBodyMatches.join(', ')}`);
  }
  if (genericTermMatches.length) {
    reasons.push(
      `Generic term/code matches are weak evidence: ${Array.from(
        new Set(genericTermMatches.map(({ term }) => term))
      ).join(', ')}`
    );
  }
  for (const match of phraseMatches) {
    const isTechnicalPhrase = technicalPhraseMatches.some(
      (technicalMatch) =>
        technicalMatch.phrase === match.phrase &&
        technicalMatch.location === match.location
    );
    reasons.push(
      isTechnicalPhrase
        ? `Specific technical phrase in ${match.location}: "${match.phrase}"`
        : `Weak phrase match in ${match.location}: "${match.phrase}"`
    );
  }
  for (const match of combinationScoring.matches) {
    reasons.push(
      `Meaningful related terms in ${match.location}: ${match.terms.join(' + ')}`
    );
  }
  for (const match of combinationScoring.genericMatches) {
    reasons.push(
      `Ignored generic combination in ${match.location}: ${match.terms.join(' + ')}`
    );
  }
  if (topicMismatches.length) {
    reasons.push(`Unrelated topic in title: ${topicMismatches.join(', ')} (-20)`);
  }
  if (domainRunbookQualified) {
    reasons.push(
      'Domain-specific runbook qualified: incident domain, matching error/technical evidence, troubleshooting signal, and corroborating context matched.'
    );
  } else {
    const missingDomainEvidence = [];
    if (domainMatches.length === 0) {
      missingDomainEvidence.push('incident-domain match');
    }
    if (!hasIncidentTechnicalEvidence) {
      missingDomainEvidence.push('matching error code or specific incident technical evidence');
    }
    if (domainRunbookSignals.length === 0) {
      missingDomainEvidence.push('troubleshooting/diagnostic/runbook signal');
    }
    if (corroboratingContextMatches.length === 0) {
      missingDomainEvidence.push('corroborating deployment/failure/regression/log/investigation context');
    }
    reasons.push(
      `Domain-specific runbook not qualified: missing ${missingDomainEvidence.join(', ')}.`
    );
  }
  if (technicalRunbookQualified) {
    reasons.push(
      'General technical runbook qualified: meaningful API/HTTP error subject in title, matching error code, and substantive technical investigation steps matched.'
    );
  } else {
    const missingTechnicalEvidence = [];
    if (meaningfulTechnicalTitleMatches.length === 0) {
      missingTechnicalEvidence.push('meaningful API/HTTP error subject in title');
    }
    if (errorCodeMatches.length === 0) {
      missingTechnicalEvidence.push('matching error code');
    }
    if (substantiveTechnicalContextMatches.length === 0) {
      missingTechnicalEvidence.push('substantive technical investigation steps');
    }
    reasons.push(
      `General technical runbook not qualified: missing ${missingTechnicalEvidence.join(', ')}. Generic operational terms alone are insufficient.`
    );
  }
  if (evidenceRules.length) {
    reasons.push(`Evidence rule matched: ${evidenceRules.join('; ')}.`);
  } else {
    reasons.push(
      'Rejected: neither the domain-specific runbook nor the general technical-runbook criteria were met.'
    );
  }
  if (score < MIN_RELEVANCE_SCORE) {
    reasons.push(`Below relevance threshold (${MIN_RELEVANCE_SCORE})`);
  } else if (!evidenceRules.length) {
    reasons.push('Score threshold met, but high-confidence evidence is insufficient.');
  } else {
    reasons.push('Accepted: score threshold and high-confidence evidence are met.');
  }

  return {
    page: {
      ...page,
      relevance: {
        score: Number(score.toFixed(2)),
        threshold: MIN_RELEVANCE_SCORE,
        accepted,
        titleMatches: distinctTitleMatches,
        bodyMatches: distinctBodyMatches,
        genericTermMatches,
        phraseMatches,
        technicalPhraseMatches,
        combinationMatches: combinationScoring.matches,
        genericCombinationMatches: combinationScoring.genericMatches,
        domainMatches,
        operationalContextMatches,
        actionableContextMatches,
        domainRunbookSignals,
        corroboratingContextMatches,
        errorCodeMatches,
        apiMatches,
        meaningfulTechnicalTitleMatches,
        substantiveTechnicalContextMatches,
        topicMismatches,
        topicPenalties: topicMismatches.map((topic) => ({
          topic,
          score: -20,
        })),
        evidenceRules,
        reasons,
      },
    },
    accepted,
    score,
  };
};
