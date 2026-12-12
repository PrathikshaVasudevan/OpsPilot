import assert from 'node:assert/strict';
import test from 'node:test';
import { buildIncidentInvestigation } from '../src/frontend/main-ui-kit/incident-investigation.js';

const paymentIssue = {
  key: 'PLAT-33510',
  self: 'https://example.atlassian.net/rest/api/3/issue/10001',
  fields: {
    summary: 'Payment API HTTP 500 after deployment',
    description: 'Payment API requests are failing with HTTP 500 after the latest deployment.',
  },
};

test('builds a deployment hypothesis only from supported payment evidence', () => {
  const result = buildIncidentInvestigation({
    issue: paymentIssue,
    comments: [
      {
        id: 'comment-1',
        created: '2026-12-12T12:00:00.000Z',
        body: 'The failures started immediately after deployment.',
      },
    ],
    confluencePages: [
      {
        id: 'page-1',
        title: 'RB - Billing Health Monitoring',
        url: 'https://example.atlassian.net/wiki/pages/page-1',
        preview: 'Investigate payment requests failing with HTTP 500 after deployment.',
      },
    ],
  });

  assert.equal(result.incident.affectedService, 'Payment API');
  assert.deepEqual(result.incident.errorCodes, ['500']);
  assert.equal(result.hypotheses.length, 1);
  assert.equal(result.hypotheses[0].confidence, 'medium');
  assert.match(result.hypotheses[0].title, /Payment API/);
  assert.equal(
    result.hypotheses[0].supportingEvidence.includes('jira-issue:PLAT-33510'),
    true
  );
  assert.equal(
    result.hypotheses[0].supportingEvidence.includes('jira-comment:comment-1'),
    true
  );
  assert.equal(
    result.hypotheses[0].supportingEvidence.includes('confluence-page:page-1'),
    true
  );
  assert.equal(
    result.hypotheses[0].contradictingOrMissingEvidence.some((item) =>
      /deployment diff/.test(item)
    ),
    true
  );
  assert.equal(
    result.evidence.sources.some((source) => source.id === 'confluence-page:page-1'),
    true
  );
});

test('does not create unsupported hypotheses from insufficient evidence', () => {
  const result = buildIncidentInvestigation({
    issue: {
      key: 'PLAT-99999',
      fields: {
        summary: 'API requests are failing',
        description: 'The API is failing.',
      },
    },
  });

  assert.deepEqual(result.hypotheses, []);
  assert.equal(
    result.evidence.unknowns.includes(
      'The root cause has not been confirmed by the available evidence.'
    ),
    true
  );
  assert.equal(result.evidence.sources.length, 1);
});

test('separates linked issues from supporting evidence and creates verified links', () => {
  const result = buildIncidentInvestigation({
    issue: {
      ...paymentIssue,
      self: 'https://example.atlassian.net/rest/api/3/issue/10001',
    },
    comments: [
      {
        id: '84900',
        body: 'The issue started immediately after deployment.',
      },
    ],
    linkedIssues: [
      {
        key: 'PLAT-33255',
        self: 'https://api.atlassian.com/ex/jira/cloud-id/rest/api/3/issue/10002',
        url: 'https://api.atlassian.com/browse/PLAT-33255',
        relationship: 'is related to',
        fields: {
          summary: 'Notifications upgrade for platform links',
          status: { name: 'To Do' },
        },
      },
    ],
    confluencePages: [
      {
        id: '1179697',
        title: 'RB - Billing Health Monitoring',
        url: 'https://example.atlassian.net/wiki/pages/1179697',
        preview: 'Billing health runbook.',
      },
    ],
    siteUrl: 'https://example.atlassian.net',
  });

  assert.deepEqual(result.incident.relatedIssues, [
    {
      key: 'PLAT-33255',
      summary: 'Notifications upgrade for platform links',
      status: 'To Do',
      relationship: 'is related to',
      url: 'https://example.atlassian.net/browse/PLAT-33255',
      sourceId: 'jira-issue:PLAT-33255',
    },
  ]);
  assert.equal(
    result.evidence.sources.some(
      (source) => source.id === 'jira-issue:PLAT-33255'
    ),
    false
  );
  assert.equal(
    result.hypotheses[0].supportingEvidence.includes(
      'jira-issue:PLAT-33255'
    ),
    false
  );

  const issueSource = result.evidence.sources.find(
    (source) => source.id === 'jira-issue:PLAT-33510'
  );
  const commentSource = result.evidence.sources.find(
    (source) => source.id === 'jira-comment:84900'
  );
  assert.equal(
    issueSource.url,
    'https://example.atlassian.net/browse/PLAT-33510'
  );
  assert.equal(
    commentSource.url,
    'https://example.atlassian.net/browse/PLAT-33510?focusedCommentId=84900'
  );
});

test('does not construct a Jira source link from an unverified identifier', () => {
  const result = buildIncidentInvestigation({
    issue: {
      key: 'PLAT-33510',
      self: 'not-a-valid-url',
      fields: {
        summary: 'Payment API HTTP 500',
        description: 'Payment API requests fail with HTTP 500.',
      },
    },
  });

  assert.equal(result.evidence.sources[0].url, '');
});

test('builds an authentication hypothesis for HTTP 401 plus configuration evidence', () => {
  const result = buildIncidentInvestigation({
    issue: {
      key: 'PLAT-33511',
      fields: {
        summary: 'Authentication API HTTP 401 after configuration update',
        description:
          'Authentication API requests fail with HTTP 401 after the token configuration update.',
      },
    },
  });

  assert.equal(result.hypotheses.length, 1);
  assert.match(result.hypotheses[0].title, /configuration or token validation/i);
  assert.equal(result.hypotheses[0].confidence, 'low');
  assert.equal(
    result.checklist.some((step) => /token signature/.test(step)),
    true
  );
});
