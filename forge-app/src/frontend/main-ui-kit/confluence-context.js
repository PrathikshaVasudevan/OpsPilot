import { deduplicateTermCombinations } from './confluence-ranking.js';
import { logConfluenceStage } from './confluence-diagnostics.js';
import {
  MIN_RELEVANCE_SCORE,
  scoreConfluencePage,
} from './confluence-relevance.js';

const MAX_DISPLAY_RESULTS = 5;
const MAX_STRICT_CANDIDATES = 8;
const MAX_SEARCH_CANDIDATES = 12;
const MAX_QUERY_TERMS = 12;
const MAX_QUERY_GROUPS = 8;
const MAX_PREVIEW_LENGTH = 240;
const MAX_RANK_TEXT_LENGTH = 16000;
const inFlightSearches = new Map();

const STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'after',
  'again',
  'all',
  'are',
  'as',
  'at',
  'be',
  'been',
  'by',
  'can',
  'could',
  'did',
  'do',
  'does',
  'during',
  'each',
  'from',
  'further',
  'for',
  'had',
  'has',
  'have',
  'how',
  'in',
  'into',
  'is',
  'it',
  'its',
  'just',
  'latest',
  'most',
  'new',
  'not',
  'now',
  'only',
  'of',
  'on',
  'or',
  'our',
  'over',
  'per',
  'same',
  'should',
  'since',
  'than',
  'that',
  'the',
  'then',
  'this',
  'to',
  'under',
  'until',
  'using',
  'via',
  'was',
  'were',
  'when',
  'where',
  'which',
  'will',
  'with',
  'would',
  'yet',
]);

const LOW_VALUE_TERMS = new Set([
  'begin',
  'began',
  'cause',
  'caused',
  'doing',
  'get',
  'getting',
  'go',
  'going',
  'happen',
  'happened',
  'make',
  'made',
  'occur',
  'occurred',
  'provide',
  'provided',
  'return',
  'returned',
  'returning',
  'run',
  'running',
  'start',
  'started',
  'starting',
  'use',
  'used',
  'working',
]);

const TECHNICAL_TERMS = new Set([
  'api',
  'deployment',
  'deploy',
  'http',
  'payment',
  'request',
  'response',
  'server',
  'status',
]);

const LOW_VALUE_WEIGHTS = new Map([
  ['service', 0.35],
  ['error', 0.7],
  ['errors', 0.7],
  ['failure', 0.7],
  ['failures', 0.7],
]);

const isRecord = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const getString = (value, property) => {
  const result = isRecord(value) ? value[property] : undefined;
  return typeof result === 'string' && result.trim() ? result.trim() : '';
};

const getId = (value) => {
  if (typeof value === 'string' && value.trim()) {
    return value.trim();
  }

  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return String(value);
  }

  return '';
};

export const extractAdfText = (document, maxLength = Number.POSITIVE_INFINITY) => {
  if (!isRecord(document) || document.type !== 'doc' || !Array.isArray(document.content)) {
    return '';
  }

  const parts = [];
  let length = 0;

  const visit = (nodes) => {
    for (const node of nodes) {
      if (length >= maxLength) {
        return;
      }

      if (!isRecord(node)) {
        continue;
      }

      if (node.type === 'text' && typeof node.text === 'string') {
        const text = node.text.slice(0, maxLength - length);
        parts.push(text, ' ');
        length += text.length + 1;
      } else if (node.type === 'hardBreak') {
        parts.push(' ');
        length += 1;
      }

      if (Array.isArray(node.content)) {
        visit(node.content);
      }
    }
  };

  visit(document.content);
  return parts.join('').replace(/\s+/g, ' ').trim();
};

const tokenize = (value) =>
  value.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];

const isUsefulTerm = (term) =>
  !STOP_WORDS.has(term) &&
  !LOW_VALUE_TERMS.has(term) &&
  (term.length > 1 || /^\d{2,}$/.test(term));

const getTermWeight = (term, source) => {
  let weight = source === 'summary' ? 4 : 2;
  if (/^\d{2,}$/.test(term) || /\d/.test(term)) {
    weight += 3;
  }
  if (TECHNICAL_TERMS.has(term)) {
    weight += 1.5;
  }
  weight *= LOW_VALUE_WEIGHTS.get(term) || 1;
  return weight;
};

const extractIssueSignals = (issue) => {
  const fields = isRecord(issue?.fields) ? issue.fields : {};
  const summary = typeof fields.summary === 'string' ? fields.summary : '';
  const description =
    typeof fields.description === 'string'
      ? fields.description
      : extractAdfText(fields.description);

  const termMap = new Map();
  const phraseMap = new Map();
  const sourceTokens = { summary: tokenize(summary), description: tokenize(description) };

  for (const [source, tokens] of Object.entries(sourceTokens)) {
    for (const term of tokens) {
      if (!isUsefulTerm(term)) {
        continue;
      }

      const current = termMap.get(term) || {
        term,
        summary: false,
        description: false,
        weight: 0,
      };
      if (!current[source]) {
        current[source] = true;
        current.weight += getTermWeight(term, source);
      }
      termMap.set(term, current);
    }

    for (let index = 0; index < tokens.length - 1; index += 1) {
      const first = tokens[index];
      const second = tokens[index + 1];
      if (!isUsefulTerm(first) || !isUsefulTerm(second)) {
        continue;
      }

      const phrase = `${first} ${second}`;
      const weight =
        (source === 'summary' ? 8 : 4) +
        (/^http \d+$/.test(phrase) ? 5 : 0);
      const current = phraseMap.get(phrase) || {
        phrase,
        terms: [first, second],
        summary: false,
        description: false,
        weight: 0,
      };
      if (!current[source]) {
        current[source] = true;
        current.weight += weight;
      }
      phraseMap.set(phrase, current);
    }
  }

  const terms = Array.from(termMap.values()).sort(
    (left, right) => right.weight - left.weight
  );
  const phrases = Array.from(phraseMap.values()).sort(
    (left, right) => right.weight - left.weight
  );
  const summaryTerms = terms.filter((term) => term.summary);
  const descriptionTerms = terms.filter((term) => term.description);
  const combinations = [];

  for (const summaryTerm of summaryTerms) {
    for (const descriptionTerm of descriptionTerms) {
      if (summaryTerm.term === descriptionTerm.term) {
        continue;
      }
      combinations.push({
        terms: [summaryTerm.term, descriptionTerm.term],
        weight: summaryTerm.weight + descriptionTerm.weight,
      });
    }
  }

  const uniqueCombinations = deduplicateTermCombinations(combinations).sort(
    (left, right) => right.weight - left.weight
  );

  return {
    terms,
    phrases,
    combinations: uniqueCombinations.slice(0, 4),
    queryTerms: terms.slice(0, MAX_QUERY_TERMS),
  };
};

const escapeCqlValue = (value) =>
  value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

const createTermClause = (term) =>
  `text ~ "${escapeCqlValue(term)}"`;

const createPhraseClause = (phrase) =>
  `text ~ "${escapeCqlValue(`"${phrase}"`)}"`;

const deduplicateGroups = (groups) => {
  const seen = new Set();
  return groups.filter((group) => {
    const key = group
      .map((clause) => `${clause.type}:${clause.value}`)
      .sort()
      .join('&');
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
};

const getSearchStages = (signals) => {
  const strictGroups = [];
  const summaryPhrases = signals.phrases.filter((phrase) => phrase.summary);
  const errorPhrase = signals.phrases.find((phrase) =>
    /^http \d{2,}$/.test(phrase.phrase)
  );
  const domainPhrase = summaryPhrases.find(
    (phrase) => phrase.phrase !== errorPhrase?.phrase
  );

  if (domainPhrase && errorPhrase) {
    strictGroups.push([
      { type: 'phrase', value: domainPhrase.phrase },
      { type: 'phrase', value: errorPhrase.phrase },
    ]);
  }

  strictGroups.push(
    ...signals.phrases.slice(0, MAX_QUERY_GROUPS).map((phrase) => [
      { type: 'phrase', value: phrase.phrase },
    ])
  );
  strictGroups.push(
    ...signals.combinations.map((combination) =>
      combination.terms.map((term) => ({ type: 'term', value: term }))
    )
  );

  const broadGroups = [
    ...signals.phrases.map((phrase) =>
      phrase.terms.map((term) => ({ type: 'term', value: term }))
    ),
    ...signals.combinations.map((combination) =>
      combination.terms.map((term) => ({ type: 'term', value: term }))
    ),
  ];

  if (!broadGroups.length && signals.queryTerms.length) {
    broadGroups.push([
      { type: 'term', value: signals.queryTerms[0].term },
    ]);
  }

  return {
    strictGroups: deduplicateGroups(strictGroups).slice(0, MAX_QUERY_GROUPS),
    broadGroups: deduplicateGroups(broadGroups).slice(0, MAX_QUERY_GROUPS),
  };
};

const buildCqlQuery = (groups) => {
  const groupClauses = groups.map((group) =>
    `(${group
      .map((clause) =>
        clause.type === 'phrase'
          ? createPhraseClause(clause.value)
          : createTermClause(clause.value)
      )
      .join(' AND ')})`
  );
  return `type = page AND (${groupClauses.join(' OR ')})`;
};

const normalizeSearchResult = (result, siteUrl) => {
  if (!isRecord(result)) {
    return null;
  }

  const content = isRecord(result.content) ? result.content : {};
  const contentLinks = isRecord(content._links) ? content._links : {};
  const type = (
    getString(content, 'type') || getString(result, 'entityType')
  ).toLowerCase();

  if (type && type !== 'page') {
    return null;
  }

  const id = getId(content.id) || getId(result.id);
  if (!id) {
    return null;
  }

  const title =
    getString(result, 'title') ||
    getString(content, 'title') ||
    'Untitled page';
  const sourceUrl =
    getString(result, 'url') || getString(contentLinks, 'webui');
  const baseUrl = getString(contentLinks, 'base');

  return {
    id,
    title,
    url: resolvePageUrl(sourceUrl, baseUrl, siteUrl),
    sourceUrl,
    baseUrl,
  };
};

const resolvePageUrl = (candidate, baseUrl, siteUrl) => {
  if (typeof candidate !== 'string' || !candidate.trim()) {
    return null;
  }

  try {
    const siteOrigin = new URL(siteUrl).origin;
    let url;

    if (/^https?:\/\//i.test(candidate)) {
      url = new URL(candidate);
    } else if (candidate.startsWith('/wiki/')) {
      url = new URL(candidate, siteOrigin);
    } else {
      const base = baseUrl
        ? new URL(baseUrl, siteOrigin)
        : new URL(siteOrigin);
      const basePath = base.pathname.replace(/\/+$/, '');
      const relativePath = candidate.replace(/^\/+/, '');
      url = new URL(`${basePath}/${relativePath}`, base.origin);
    }

    return url.origin === siteOrigin ? url.href : null;
  } catch {
    return null;
  }
};

const normalizeAdfDocument = (value) => {
  let document = isRecord(value) && 'value' in value ? value.value : value;

  if (typeof document === 'string') {
    try {
      document = JSON.parse(document);
    } catch {
      return null;
    }
  }

  return isRecord(document) &&
    document.type === 'doc' &&
    Array.isArray(document.content)
    ? document
    : null;
};

const getPageUrl = (candidate, links, siteUrl) => {
  const baseUrl = getString(links, 'base') || candidate.baseUrl;
  const options = [candidate.sourceUrl, getString(links, 'webui')];

  for (const option of options) {
    const url = resolvePageUrl(option, baseUrl, siteUrl);
    if (url) {
      return url;
    }
  }

  return null;
};

const fetchPageContext = async (candidate, siteUrl, requestConfluence) => {
  try {
    const response = await requestConfluence(
      `/wiki/api/v2/pages/${encodeURIComponent(candidate.id)}?body-format=atlas_doc_format`,
      { headers: { Accept: 'application/json' } }
    );

    if (!response.ok) {
      throw new Error(`Confluence returned HTTP ${response.status}.`);
    }

    const page = await response.json();
    if (
      !isRecord(page) ||
      getId(page.id) !== candidate.id ||
      !isRecord(page.body)
    ) {
      throw new Error('Confluence returned an unexpected page response.');
    }

    const adfDocument = normalizeAdfDocument(page.body.atlas_doc_format);
    if (!adfDocument) {
      throw new Error('The page did not include a readable ADF body.');
    }

    const links = isRecord(page._links) ? page._links : {};
    const text = extractAdfText(adfDocument, MAX_PREVIEW_LENGTH + 1);
    const preview =
      text.length > MAX_PREVIEW_LENGTH
        ? `${text.slice(0, MAX_PREVIEW_LENGTH).trimEnd()}...`
        : text || 'No text preview available.';

    return {
      id: candidate.id,
      title: getString(page, 'title') || candidate.title,
      url: getPageUrl(candidate, links, siteUrl),
      adfDocument,
      preview,
      contentError: null,
    };
  } catch (error) {
    return {
      id: candidate.id,
      title: candidate.title,
      url: candidate.url,
      adfDocument: null,
      preview: 'Page content could not be retrieved.',
      contentError:
        error instanceof Error
          ? error.message
          : 'An unexpected error occurred while retrieving this page.',
    };
  }
};

const searchConfluenceCandidates = async (
  groups,
  limit,
  siteUrl,
  requestConfluence
) => {
  if (!groups.length || limit <= 0) {
    return [];
  }

  const cql = buildCqlQuery(groups);
  const query = new URLSearchParams({
    cql,
    limit: String(limit),
  });
  const response = await requestConfluence(
    `/wiki/rest/api/search?${query.toString()}`,
    { headers: { Accept: 'application/json' } }
  );

  if (!response.ok) {
    throw new Error(`Confluence search returned HTTP ${response.status}.`);
  }

  const data = await response.json();
  if (!isRecord(data) || !Array.isArray(data.results)) {
    throw new Error('Confluence returned an unexpected search response.');
  }

  const candidatesById = new Map();
  for (const result of data.results) {
    const candidate = normalizeSearchResult(result, siteUrl);
    if (candidate && !candidatesById.has(candidate.id)) {
      candidatesById.set(candidate.id, candidate);
    }
  }

  return Array.from(candidatesById.values()).slice(0, limit);
};

const rankPages = (pages, signals) =>
  pages
    .map((page) =>
      scoreConfluencePage(
        page,
        signals,
        page.adfDocument
          ? extractAdfText(page.adfDocument, MAX_RANK_TEXT_LENGTH)
          : ''
      )
    )
    .sort((left, right) => right.score - left.score);

const searchConfluencePages = async (
  signals,
  siteUrl,
  requestConfluence
) => {
  const { strictGroups, broadGroups } = getSearchStages(signals);
  const candidatesById = new Map();
  const pagesById = new Map();
  let strictCandidateCount = 0;
  let expandedCandidateCount = 0;

  if (strictGroups.length) {
    const strictCandidates = await searchConfluenceCandidates(
      strictGroups,
      MAX_STRICT_CANDIDATES,
      siteUrl,
      requestConfluence
    );
    strictCandidateCount = strictCandidates.length;
    for (const candidate of strictCandidates) {
      candidatesById.set(candidate.id, candidate);
    }

    const strictPages = await Promise.all(
      strictCandidates.map((candidate) =>
        fetchPageContext(candidate, siteUrl, requestConfluence)
      )
    );
    for (const page of strictPages) {
      pagesById.set(page.id, page);
    }
  }

  let rankedPages = rankPages(Array.from(pagesById.values()), signals);
  const relevantCount = rankedPages.filter((result) => result.accepted).length;
  const remainingCapacity = MAX_SEARCH_CANDIDATES - candidatesById.size;

  if (
    relevantCount < MAX_DISPLAY_RESULTS &&
    remainingCapacity > 0 &&
    broadGroups.length
  ) {
    const broadCandidates = await searchConfluenceCandidates(
      broadGroups,
      remainingCapacity,
      siteUrl,
      requestConfluence
    );
    const newCandidates = broadCandidates.filter(
      (candidate) => !candidatesById.has(candidate.id)
    );
    expandedCandidateCount = newCandidates.length;

    for (const candidate of newCandidates) {
      candidatesById.set(candidate.id, candidate);
    }

    const broadPages = await Promise.all(
      newCandidates.map((candidate) =>
        fetchPageContext(candidate, siteUrl, requestConfluence)
      )
    );
    for (const page of broadPages) {
      pagesById.set(page.id, page);
    }

    rankedPages = rankPages(Array.from(pagesById.values()), signals);
  }

  const selectedPages = rankedPages
    .filter((result) => result.accepted)
    .slice(0, MAX_DISPLAY_RESULTS)
    .map((result) => result.page);

  return {
    keywords: signals.terms.map((signal) => signal.term),
    pages: selectedPages,
    diagnostics: {
      minimumScore: MIN_RELEVANCE_SCORE,
      candidateLimit: MAX_SEARCH_CANDIDATES,
      strictCandidateCount,
      expandedCandidateCount,
      candidates: rankedPages.map(({ page }) => ({
        title: page.title,
        ...page.relevance,
      })),
    },
  };
};

export const loadConfluenceContext = async (
  issue,
  siteUrl,
  accountId,
  environmentType,
  requestConfluence
) => {
  const signals = extractIssueSignals(issue);
  if (!signals.terms.length) {
    logConfluenceStage('search-skipped-no-terms', environmentType);
    return {
      keywords: [],
      pages: [],
      diagnostics: {
        minimumScore: MIN_RELEVANCE_SCORE,
        candidateLimit: MAX_SEARCH_CANDIDATES,
        strictCandidateCount: 0,
        expandedCandidateCount: 0,
        candidates: [],
      },
    };
  }

  logConfluenceStage('search-started', environmentType);

  const issueKey =
    typeof issue?.key === 'string' && issue.key.trim()
      ? issue.key.trim()
      : '';
  const userIdentity =
    typeof accountId === 'string' && accountId.trim()
      ? accountId.trim()
      : '';

  let request;
  if (!issueKey || !userIdentity) {
    request = searchConfluencePages(signals, siteUrl, requestConfluence);
  } else {
    const requestKey = JSON.stringify([
      siteUrl,
      userIdentity,
      issueKey,
      signals.terms.map(({ term, weight }) => [term, weight]),
      signals.phrases.map(({ phrase, weight }) => [phrase, weight]),
      signals.combinations.map(({ terms }) => terms),
    ]);
    const existingRequest = inFlightSearches.get(requestKey);
    if (existingRequest) {
      logConfluenceStage('in-flight-request-reused', environmentType);
      request = existingRequest;
    } else {
      request = searchConfluencePages(signals, siteUrl, requestConfluence);
      inFlightSearches.set(requestKey, request);

      const removeRequest = () => {
        if (inFlightSearches.get(requestKey) === request) {
          inFlightSearches.delete(requestKey);
        }
      };
      request.then(removeRequest, removeRequest);
    }
  }

  const result = await request;
  logConfluenceStage('search-completed', environmentType);
  logConfluenceStage('candidate-scoring-completed', environmentType);
  return result;
};
