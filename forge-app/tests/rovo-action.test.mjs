import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createConfluenceRouteAdapter,
  createRovoActionHandler,
  loadTeamworkGraphContext,
  normalizeIssueKey,
  resolveIssueKey,
} from '../src/resolvers/rovo-action.js';

test('validates and sanitizes Jira issue keys', () => {
  assert.equal(normalizeIssueKey(' plat-33510 '), 'PLAT-33510');
  assert.equal(normalizeIssueKey('PLAT-0'), '');
  assert.equal(normalizeIssueKey('PLAT-33510/../../secret'), '');
  assert.equal(normalizeIssueKey(33510), '');
});

test('creates safe Forge routes for Confluence search and page requests', async () => {
  const routes = [];
  const adapter = createConfluenceRouteAdapter(async (routeValue) => {
    routes.push(routeValue.value);
    return { ok: true };
  });

  await adapter('/wiki/rest/api/search?cql=text%20~%20%22payment%22&limit=8');
  await adapter('/wiki/api/v2/pages/12345?body-format=atlas_doc_format');

  assert.deepEqual(routes, [
    '/wiki/rest/api/search?cql=text+%7E+%22payment%22&limit=8',
    '/wiki/api/v2/pages/12345?body-format=atlas_doc_format',
  ]);
});

test('prefers trusted Forge issue context over model-supplied input', () => {
  assert.equal(
    resolveIssueKey(
      { issueKey: 'PLAT-99999', context: { jira: { issueKey: 'PLAT-33510' } } },
      { jira: { issueKey: 'PLAT-33510' } }
    ),
    'PLAT-33510'
  );
});

test('uses invocation context for authorization instead of model-supplied account IDs', async () => {
  let observedAccountId = 'not-called';
  const issue = {
    id: '10001',
    key: 'PLAT-33510',
    self: 'https://example.atlassian.net/rest/api/3/issue/10001',
    fields: {
      summary: 'Payment API HTTP 500 after deployment',
      description: 'Payment API requests fail with HTTP 500 after deployment.',
      issuelinks: [],
    },
  };
  const handler = createRovoActionHandler({
    apiClient: {
      asUser: (...args) => {
        observedAccountId = args.length ? args[0] : undefined;
        return {
          requestJira: async () => ({
            ok: true,
            status: 200,
            json: async () => issue,
          }),
          requestConfluence: async () => ({
            ok: true,
            status: 200,
            json: async () => ({ results: [] }),
          }),
          requestTeamworkGraph: async () => ({
            ok: true,
            status: 200,
            json: async () => ({ data: { jiraWorkItemHierarchy: { edges: [] } } }),
          }),
        };
      },
    },
    loadConfluenceContextFn: async () => ({ pages: [] }),
  });

  const result = await handler(
    {
      context: {
        accountId: 'account-1',
        cloudId: 'cloud-1',
        jira: { issueKey: 'PLAT-33510' },
      },
    },
    {}
  );

  assert.equal(result.status, 'success');
  assert.equal(observedAccountId, undefined);
});

test('returns a validation error without calling Jira', async () => {
  let called = false;
  const handler = createRovoActionHandler({
    apiClient: {
      asUser: () => {
        called = true;
        return {};
      },
    },
  });

  const result = await handler(
    { issueKey: 'invalid' },
    { accountId: 'account-1' }
  );

  assert.equal(result.status, 'error');
  assert.equal(called, false);
});

test('returns partial failures without failing the entire investigation', async () => {
  const issue = {
    id: '10001',
    key: 'PLAT-33510',
    self: 'https://example.atlassian.net/rest/api/3/issue/10001',
    fields: {
      summary: 'Payment API HTTP 500 after deployment',
      description: 'Payment API requests fail with HTTP 500 after deployment.',
      issuelinks: [],
    },
  };
  const requestJira = async (path) => {
    const routeValue = path.value;
    if (routeValue.includes('/comment')) {
      return {
        ok: false,
        status: 429,
        json: async () => ({}),
      };
    }

    return {
      ok: true,
      status: 200,
      json: async () => issue,
    };
  };
  const handler = createRovoActionHandler({
    apiClient: {
      asUser: () => ({
        requestJira,
        requestConfluence: async () => ({
          ok: true,
          status: 200,
          json: async () => ({ results: [] }),
        }),
        requestTeamworkGraph: async () => ({
          ok: true,
          status: 200,
          json: async () => ({ data: { jiraWorkItemHierarchy: { edges: [] } } }),
        }),
      }),
    },
    loadConfluenceContextFn: async () => ({ pages: [] }),
  });

  const result = await handler(
    {
      context: {
        cloudId: 'cloud-1',
        jira: { issueKey: 'PLAT-33510', url: 'https://example.atlassian.net/browse/PLAT-33510' },
      },
    },
    { accountId: 'account-1' }
  );

  assert.equal(result.status, 'success');
  assert.equal(result.incident.issueKey, 'PLAT-33510');
  assert.equal(result.partialFailures.length > 0, true);
  assert.equal(result.teamworkGraph.status, 'empty');
});

test('preserves linked issue relationship types and keeps them out of evidence', async () => {
  const mainIssue = {
    id: '10001',
    key: 'PLAT-33510',
    self: 'https://example.atlassian.net/rest/api/3/issue/10001',
    fields: {
      summary: 'Payment API HTTP 500 after deployment',
      description: 'Payment API requests fail with HTTP 500 after deployment.',
      issuelinks: [
        {
          type: {
            name: 'Relates',
            inward: 'is related to',
            outward: 'relates to',
          },
          inwardIssue: {
            key: 'PLAT-33255',
          },
        },
      ],
    },
  };
  const linkedIssue = {
    id: '10002',
    key: 'PLAT-33255',
    self: 'https://api.atlassian.com/ex/jira/cloud-id/rest/api/3/issue/10002',
    fields: {
      summary: 'Notifications upgrade for platform links',
      status: { name: 'To Do' },
      description: 'Notifications upgrade.',
    },
  };
  const requestJira = async (path) => {
    const routeValue = path.value;
    if (routeValue.includes('/comment')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ comments: [] }),
      };
    }
    if (routeValue.includes('/PLAT-33255')) {
      return {
        ok: true,
        status: 200,
        json: async () => linkedIssue,
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => mainIssue,
    };
  };
  const handler = createRovoActionHandler({
    apiClient: {
      asUser: () => ({
        requestJira,
        requestConfluence: async () => ({
          ok: true,
          status: 200,
          json: async () => ({ results: [] }),
        }),
        requestTeamworkGraph: async () => ({
          ok: true,
          status: 200,
          json: async () => ({ data: { jiraWorkItemHierarchy: { edges: [] } } }),
        }),
      }),
    },
    loadConfluenceContextFn: async () => ({ pages: [] }),
  });

  const result = await handler(
    {
      context: {
        cloudId: 'cloud-1',
        jira: {
          issueKey: 'PLAT-33510',
          url: 'https://example.atlassian.net/browse/PLAT-33510',
        },
      },
    },
    { accountId: 'account-1' }
  );

  assert.equal(result.status, 'success');
  assert.equal(result.incident.relatedIssues[0].relationship, 'is related to');
  assert.equal(
    result.incident.relatedIssues[0].url,
    'https://example.atlassian.net/browse/PLAT-33255'
  );
  assert.equal(
    result.evidence.sources.some(
      (source) => source.id === 'jira-issue:PLAT-33255'
    ),
    false
  );
});

test('reports Confluence permission failure as a partial failure', async () => {
  const issue = {
    id: '10001',
    key: 'PLAT-33510',
    self: 'https://example.atlassian.net/rest/api/3/issue/10001',
    fields: {
      summary: 'Payment API HTTP 500 after deployment',
      description: 'Payment API requests fail with HTTP 500 after deployment.',
      issuelinks: [],
    },
  };
  const handler = createRovoActionHandler({
    apiClient: {
      asUser: () => ({
        requestJira: async (path) => {
          if (path.value.includes('/comment')) {
            return {
              ok: true,
              status: 200,
              json: async () => ({ comments: [] }),
            };
          }
          return {
            ok: true,
            status: 200,
            json: async () => issue,
          };
        },
        requestConfluence: async () => ({
          ok: true,
          status: 200,
          json: async () => ({ results: [] }),
        }),
        requestTeamworkGraph: async () => ({
          ok: true,
          status: 200,
          json: async () => ({ data: { jiraWorkItemHierarchy: { edges: [] } } }),
        }),
      }),
    },
    loadConfluenceContextFn: async () => {
      throw new Error('Confluence returned HTTP 403.');
    },
  });

  const result = await handler(
    {
      context: {
        cloudId: 'cloud-1',
        jira: {
          issueKey: 'PLAT-33510',
          url: 'https://example.atlassian.net/browse/PLAT-33510',
        },
      },
    },
    { accountId: 'account-1' }
  );

  assert.equal(result.status, 'success');
  assert.equal(
    result.partialFailures.includes('Confluence returned HTTP 403.'),
    true
  );
});

test('returns a graceful Teamwork Graph unavailable result', async () => {
  const result = await loadTeamworkGraphContext({
    requestTeamworkGraph: async () => ({
      ok: false,
      status: 403,
    }),
    cloudId: 'cloud-1',
    issueId: '10001',
    incidentText: 'Payment API HTTP 500',
  });

  assert.equal(result.status, 'unavailable');
  assert.match(result.reason, /HTTP 403/);
  assert.deepEqual(result.items, []);
});

test('returns a bounded Teamwork Graph GraphQL error reason', async () => {
  const result = await loadTeamworkGraphContext({
    requestTeamworkGraph: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        errors: [{ message: 'Field jiraWorkItemHierarchy is not available.' }],
      }),
    }),
    cloudId: 'cloud-1',
    issueId: '10001',
    incidentText: 'Payment API HTTP 500',
  });

  assert.equal(result.status, 'unavailable');
  assert.match(result.reason, /Field jiraWorkItemHierarchy is not available/);
});

test('filters Teamwork Graph results for incident relevance', async () => {
  let queryText = '';
  const result = await loadTeamworkGraphContext({
    requestTeamworkGraph: async (query) => {
      queryText = query;
      return {
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          jiraWorkItemHierarchy: {
            edges: [
              {
                node: {
                  __typename: 'JiraWorkItem',
                  id: 'ari:cloud:jira:cloud-1:issue/10002',
                  key: 'PLAT-33512',
                  summary: 'Payment API dependency incident',
                  webUrl: 'https://example.atlassian.net/browse/PLAT-33512',
                  status: { name: 'In Progress' },
                },
              },
              {
                node: {
                  __typename: 'JiraWorkItem',
                  id: 'ari:cloud:jira:cloud-1:issue/10003',
                  key: 'HR-1',
                  summary: 'Employee benefits enrollment',
                  webUrl: 'https://example.atlassian.net/browse/HR-1',
                  status: { name: 'Open' },
                },
              },
            ],
          },
        },
      }),
      };
    },
    cloudId: 'cloud-1',
    issueId: '10001',
    incidentText: 'Payment API HTTP 500',
  });

  assert.equal(result.status, 'success');
  assert.deepEqual(result.items.map((item) => item.key), ['PLAT-33512']);
  assert.match(queryText, /query opspilot_jiraHierarchy/);
});
