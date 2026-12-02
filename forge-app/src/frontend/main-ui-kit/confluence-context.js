import { requestConfluence } from '@forge/bridge';

const MAX_SEARCH_RESULTS = 5;
const MAX_KEYWORDS = 8;
const MAX_SOURCE_TEXT_LENGTH = 4000;
const MAX_PREVIEW_LENGTH = 240;
const inFlightSearches = new Map();

const STOP_WORDS = new Set([
  'a',
  'an',
  'and',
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
  'for',
  'from',
  'had',
  'has',
  'have',
  'how',
  'in',
  'into',
  'is',
  'it',
  'its',
  'of',
  'on',
  'or',
  'should',
  'than',
  'that',
  'the',
  'then',
  'this',
  'to',
  'was',
  'were',
  'when',
  'where',
  'which',
  'will',
  'with',
  'would',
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

const extractAdfText = (document, maxLength = MAX_SOURCE_TEXT_LENGTH) => {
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

const extractKeywords = (issue) => {
  const fields = isRecord(issue?.fields) ? issue.fields : {};
  const summary = typeof fields.summary === 'string' ? fields.summary : '';
  const description =
    typeof fields.description === 'string'
      ? fields.description
      : extractAdfText(fields.description);
  const source = `${summary.slice(0, 800)} ${description}`.slice(
    0,
    MAX_SOURCE_TEXT_LENGTH
  );
  const tokens = source
    .normalize('NFKC')
    .toLowerCase()
    .match(/[\p{L}\p{N}][\p{L}\p{N}_-]{1,}/gu);
  const keywords = [];
  const seen = new Set();

  for (const token of tokens || []) {
    if (!STOP_WORDS.has(token) && !seen.has(token)) {
      seen.add(token);
      keywords.push(token);
      if (keywords.length === MAX_KEYWORDS) {
        break;
      }
    }
  }

  return keywords;
};

const escapeCqlValue = (value) =>
  value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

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

const fetchPageContext = async (candidate, siteUrl) => {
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

const searchConfluencePages = async (keywords, siteUrl) => {
  const clauses = keywords.map(
    (keyword) => `text ~ "${escapeCqlValue(keyword)}"`
  );
  const cql = `type = page AND (${clauses.join(' OR ')})`;
  const query = new URLSearchParams({
    cql,
    limit: String(MAX_SEARCH_RESULTS),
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

  const candidates = Array.from(candidatesById.values()).slice(
    0,
    MAX_SEARCH_RESULTS
  );
  const pages = await Promise.all(
    candidates.map((candidate) => fetchPageContext(candidate, siteUrl))
  );

  return { keywords, pages };
};

export const loadConfluenceContext = (issue, siteUrl, accountId) => {
  const keywords = extractKeywords(issue);
  if (!keywords.length) {
    return Promise.resolve({ keywords, pages: [] });
  }

  const issueKey =
    typeof issue?.key === 'string' && issue.key.trim()
      ? issue.key.trim()
      : '';
  const userIdentity =
    typeof accountId === 'string' && accountId.trim()
      ? accountId.trim()
      : '';

  // Do not share a request between unknown users. When a Forge context does
  // provide a stable account ID, deduplicate only for the same issue/site.
  if (!issueKey || !userIdentity) {
    return searchConfluencePages(keywords, siteUrl);
  }

  const requestKey = JSON.stringify([
    siteUrl,
    userIdentity,
    issueKey,
    keywords,
  ]);
  const existingRequest = inFlightSearches.get(requestKey);
  if (existingRequest) {
    return existingRequest;
  }

  const request = searchConfluencePages(keywords, siteUrl);
  inFlightSearches.set(requestKey, request);

  const removeRequest = () => {
    if (inFlightSearches.get(requestKey) === request) {
      inFlightSearches.delete(requestKey);
    }
  };
  request.then(removeRequest, removeRequest);

  return request;
};
