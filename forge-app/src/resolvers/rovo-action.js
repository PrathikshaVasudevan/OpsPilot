import api, { route } from '@forge/api';
import { loadConfluenceContext } from '../frontend/main-ui-kit/confluence-context.js';
import { buildIncidentInvestigation } from '../frontend/main-ui-kit/incident-investigation.js';

const ISSUE_KEY_PATTERN = /^[A-Z][A-Z0-9_]*-[1-9]\d*$/;
const MAX_LINKED_ISSUES = 5;
const MAX_GRAPH_ITEMS = 10;
const GRAPH_TIMEOUT_MS = 4000;

const isRecord = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const getString = (value, property) => {
  const result = isRecord(value) ? value[property] : undefined;
  return typeof result === 'string' && result.trim() ? result.trim() : '';
};

export const normalizeIssueKey = (value) => {
  if (typeof value !== 'string') {
    return '';
  }

  const normalized = value.trim().toUpperCase();
  if (
    normalized.length > 32 ||
    !ISSUE_KEY_PATTERN.test(normalized)
  ) {
    return '';
  }

  return normalized;
};

export const resolveIssueKey = (payload, context) => {
  const trustedContextKey =
    normalizeIssueKey(context?.jira?.issueKey) ||
    normalizeIssueKey(payload?.context?.jira?.issueKey);
  if (trustedContextKey) {
    return trustedContextKey;
  }

  return normalizeIssueKey(payload?.issueKey);
};

const getAccountId = (payload, context) => {
  const candidates = [context?.accountId, payload?.context?.accountId];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim();
    }
  }

  return '';
};

const getSiteUrl = (payload, context, issue) => {
  const candidates = [
    context?.siteUrl,
    context?.jira?.url,
    payload?.context?.jira?.url,
    issue?.self,
  ];

  for (const candidate of candidates) {
    if (typeof candidate !== 'string' || !candidate.trim()) {
      continue;
    }

    try {
      return new URL(candidate).origin;
    } catch {
      // Continue to the next trusted context URL.
    }
  }

  return '';
};

const validateIssueResponse = (issue, issueKey) =>
  isRecord(issue) &&
  getString(issue, 'key') === issueKey &&
  isRecord(issue.fields);

const getLinkedIssueRelationships = (issue) => {
  const links = isRecord(issue?.fields) ? issue.fields.issuelinks : undefined;
  if (!Array.isArray(links)) {
    return [];
  }

  const relationships = [];
  for (const link of links) {
    if (!isRecord(link)) {
      continue;
    }

    for (const [field, direction] of [
      ['inwardIssue', 'inward'],
      ['outwardIssue', 'outward'],
    ]) {
      const key = normalizeIssueKey(getString(link[field], 'key'));
      if (
        key &&
        !relationships.some((relationship) => relationship.key === key)
      ) {
        relationships.push({
          key,
          relationship:
            getString(link.type, direction) ||
            getString(link.type, 'name') ||
            'Related to',
        });
      }
    }
  }

  return relationships.slice(0, MAX_LINKED_ISSUES);
};

const fetchJsonResponse = async (response, label) => {
  if (!response?.ok) {
    throw new Error(`${label} returned HTTP ${response?.status || 'unknown'}.`);
  }

  return response.json();
};

const fetchIssue = async (requestJira, issueKey) => {
  const response = await requestJira(
    route`/rest/api/3/issue/${issueKey}?fields=summary,description,status,priority,assignee,reporter,issuelinks`
  );
  const issue = await fetchJsonResponse(response, 'Jira issue');
  if (!validateIssueResponse(issue, issueKey)) {
    throw new Error('Jira returned an unexpected issue response.');
  }

  return issue;
};

const fetchComments = async (requestJira, issueKey) => {
  const response = await requestJira(
    route`/rest/api/3/issue/${issueKey}/comment?startAt=0&maxResults=10&orderBy=-created`
  );
  const data = await fetchJsonResponse(response, 'Jira comments');
  if (
    !isRecord(data) ||
    !Array.isArray(data.comments) ||
    data.comments.some((comment) => !isRecord(comment))
  ) {
    throw new Error('Jira returned an unexpected comments response.');
  }

  return data.comments.slice(0, 10);
};

const fetchLinkedIssues = async (requestJira, issue) => {
  const relationships = getLinkedIssueRelationships(issue);
  const results = await Promise.allSettled(
    relationships.map(async ({ key, relationship }) => {
      const response = await requestJira(
        route`/rest/api/3/issue/${key}?fields=summary,status,description`
      );
      const linkedIssue = await fetchJsonResponse(response, `Jira issue ${key}`);
      if (!validateIssueResponse(linkedIssue, key)) {
        throw new Error(`Jira returned an unexpected response for ${key}.`);
      }

      return {
        ...linkedIssue,
        relationship,
      };
    })
  );

  return {
    issues: results
      .filter((result) => result.status === 'fulfilled')
      .map((result) => result.value),
    failures: results
      .filter((result) => result.status === 'rejected')
      .map((result) => result.reason?.message || 'A linked issue could not be retrieved.'),
  };

};

export const createConfluenceRouteAdapter = (requestConfluence) => (path, init) => {
  const searchPrefix = '/wiki/rest/api/search?';
  if (path.startsWith(searchPrefix)) {
    const query = new URLSearchParams(path.slice(searchPrefix.length));
    return requestConfluence(route`/wiki/rest/api/search?${query}`, init);
  }

  const pageMatch = path.match(
    /^\/wiki\/api\/v2\/pages\/([^?]+)\?body-format=atlas_doc_format$/
  );
  if (pageMatch) {
    const pageId = pageMatch[1];
    return requestConfluence(
      route`/wiki/api/v2/pages/${pageId}?body-format=atlas_doc_format`,
      init
    );
  }

  throw new Error('Unsupported Confluence route.');
};

const withTimeout = (promise, timeoutMs) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Teamwork Graph timed out after ${timeoutMs} ms.`)),
      timeoutMs
    );

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });

export const loadTeamworkGraphContext = async ({
  requestTeamworkGraph,
  cloudId,
  issueId,
  incidentText,
}) => {
  if (
    typeof requestTeamworkGraph !== 'function' ||
    typeof cloudId !== 'string' ||
    !cloudId.trim() ||
    typeof issueId !== 'string' ||
    !issueId.trim()
  ) {
    return {
      status: 'unavailable',
      reason: 'Teamwork Graph context was not available for this issue.',
      items: [],
    };
  }

  const workItemAri = `ari:cloud:jira:${cloudId.trim()}:issue/${issueId.trim()}`;
  const query = `
    query opspilot_jiraHierarchy($workItemAri: ID!) {
      jiraWorkItemHierarchy(
        id: $workItemAri
        kinds: [PARENT, CHILD, BLOCKS, BLOCKED_BY, LINKED]
        first: 10
      ) {
        edges {
          node {
            __typename
            ... on JiraWorkItem {
              id
              key
              summary
              webUrl
              status {
                name
              }
            }
          }
        }
      }
    }
  `;

  try {
    const response = await withTimeout(
      requestTeamworkGraph(query, { workItemAri }),
      GRAPH_TIMEOUT_MS
    );
    if (!response?.ok) {
      return {
        status: 'unavailable',
        reason: `Teamwork Graph returned HTTP ${response?.status || 'unknown'}.`,
        items: [],
      };
    }

    const data = await response.json();
    const edges = data?.data?.jiraWorkItemHierarchy?.edges;
    if (!Array.isArray(edges)) {
      const graphErrorMessages = Array.isArray(data?.errors)
        ? data.errors
            .map((error) => getString(error, 'message'))
            .filter(Boolean)
            .slice(0, 2)
        : [];
      return {
        status: 'unavailable',
        reason: graphErrorMessages.length
          ? `Teamwork Graph returned GraphQL error: ${graphErrorMessages.join(' ')}`.slice(
              0,
              240
            )
          : 'Teamwork Graph returned an unexpected response.',
        items: [],
      };
    }

    const terms = incidentText
      .normalize('NFKC')
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu)
      ?.filter((term) => term.length > 2)
      .slice(0, 12) || [];
    const items = edges
      .map((edge) => edge?.node)
      .filter((node) => isRecord(node) && node.__typename === 'JiraWorkItem')
      .map((node) => ({
        id: getString(node, 'id'),
        key: getString(node, 'key'),
        title: getString(node, 'summary'),
        url: getString(node, 'webUrl'),
        status: getString(node.status, 'name'),
      }))
      .filter((item) => item.id && item.key)
      .filter((item) => {
        if (!terms.length) {
          return true;
        }
        const searchable = `${item.key} ${item.title}`.toLowerCase();
        return terms.some((term) => searchable.includes(term));
      })
      .slice(0, MAX_GRAPH_ITEMS);

    return {
      status: items.length ? 'success' : 'empty',
      reason: items.length
        ? ''
        : 'No relevant Teamwork Graph relationships were returned.',
      items,
    };
  } catch (error) {
    return {
      status: 'unavailable',
      reason:
        error instanceof Error
          ? error.message
          : 'Teamwork Graph context could not be retrieved.',
      items: [],
    };
  }
};

export const createRovoActionHandler =
  ({ apiClient = api, loadConfluenceContextFn = loadConfluenceContext } = {}) =>
  async (payload = {}, context = {}) => {
    const issueKey = resolveIssueKey(payload, context);
    if (!issueKey) {
      return {
        status: 'error',
        error: 'A valid Jira issue key is required.',
      };
    }

    const accountId = getAccountId(payload, context);
    const userApi = apiClient.asUser();
    const requestJira = userApi.requestJira;
    const partialFailures = [];

    let issue;
    try {
      issue = await fetchIssue(requestJira, issueKey);
    } catch (error) {
      return {
        status: 'error',
        error:
          error instanceof Error
            ? error.message
            : 'The Jira issue could not be retrieved.',
      };
    }

    const siteUrl = getSiteUrl(payload, context, issue);
    const [commentsResult, linkedResult, confluenceResult, graphResult] =
      await Promise.allSettled([
        fetchComments(requestJira, issueKey),
        fetchLinkedIssues(requestJira, issue),
        loadConfluenceContextFn(
          issue,
          siteUrl,
          accountId,
          'PRODUCTION',
          createConfluenceRouteAdapter(userApi.requestConfluence)
        ),
        loadTeamworkGraphContext({
          requestTeamworkGraph: userApi.requestTeamworkGraph,
          cloudId: payload?.context?.cloudId || context?.cloudId,
          issueId: getString(issue, 'id'),
          incidentText: [
            getString(issue.fields, 'summary'),
            getString(issue.fields, 'description'),
          ].join(' '),
        }),
      ]);

    const comments =
      commentsResult.status === 'fulfilled' ? commentsResult.value : [];
    if (commentsResult.status === 'rejected') {
      partialFailures.push(
        commentsResult.reason?.message || 'Recent comments could not be retrieved.'
      );
    }

    const linkedIssues =
      linkedResult.status === 'fulfilled'
        ? linkedResult.value.issues
        : [];
    if (linkedResult.status === 'fulfilled' && linkedResult.value.failures.length) {
      partialFailures.push(...linkedResult.value.failures);
    } else if (linkedResult.status === 'rejected') {
      partialFailures.push(
        linkedResult.reason?.message || 'Linked issues could not be retrieved.'
      );
    }

    const confluencePages =
      confluenceResult.status === 'fulfilled'
        ? confluenceResult.value.pages
        : [];
    if (confluenceResult.status === 'rejected') {
      partialFailures.push(
        confluenceResult.reason?.message ||
          'Relevant Confluence pages could not be retrieved.'
      );
    }

    const teamworkGraph =
      graphResult.status === 'fulfilled'
        ? graphResult.value
        : {
            status: 'unavailable',
            reason:
              graphResult.reason?.message ||
              'Teamwork Graph context could not be retrieved.',
            items: [],
          };

    const investigation = buildIncidentInvestigation({
      issue,
      comments,
      linkedIssues,
      confluencePages,
      siteUrl,
    });

    return {
      status: 'success',
      issueKey,
      incident: investigation.incident,
      hypotheses: investigation.hypotheses,
      checklist: investigation.checklist,
      evidence: investigation.evidence,
      teamworkGraph,
      partialFailures,
    };
  };

export const handler = createRovoActionHandler();
