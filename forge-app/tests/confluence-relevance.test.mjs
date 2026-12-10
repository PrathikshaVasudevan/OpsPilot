import assert from 'node:assert/strict';
import test from 'node:test';
import { scoreConfluencePage } from '../src/frontend/main-ui-kit/confluence-relevance.js';

const incidentSignals = {
  terms: [
    { term: 'payment', weight: 8 },
    { term: 'api', weight: 8 },
    { term: 'http', weight: 7 },
    { term: '500', weight: 10 },
    { term: 'deployment', weight: 3 },
    { term: 'errors', weight: 2 },
    { term: 'requests', weight: 2 },
    { term: 'test', weight: 1 },
    { term: 'failing', weight: 1 },
  ],
  phrases: [
    { phrase: 'payment api', weight: 8 },
    { phrase: 'http 500', weight: 13 },
  ],
  combinations: [
    { terms: ['500', 'api'], weight: 18 },
    { terms: ['api', 'errors'], weight: 10 },
    { terms: ['deployment', 'errors'], weight: 8 },
    { terms: ['payment', 'api'], weight: 16 },
    { terms: ['api', 'deployment'], weight: 11 },
    { terms: ['http', '500'], weight: 20 },
  ],
};

const authenticationSignals = {
  terms: [
    { term: 'authentication', weight: 8 },
    { term: 'api', weight: 8 },
    { term: 'http', weight: 7 },
    { term: '401', weight: 10 },
    { term: 'configuration', weight: 3 },
    { term: 'login', weight: 3 },
    { term: 'token', weight: 3 },
  ],
  phrases: [
    { phrase: 'authentication api', weight: 8 },
    { phrase: 'http 401', weight: 13 },
  ],
  combinations: [],
};

const rank = (title, body, signals = incidentSignals) =>
  scoreConfluencePage({ title }, signals, body);

test('rejects Dashloop synchronization content despite generic API/error and operational terms', () => {
  const result = rank(
    'Dashloop Synchronization Architecture',
    'The API handles 500 errors for client requests. Review logs and monitoring dashboards; use logging, troubleshooting and investigation procedures.'
  );

  assert.equal(result.score >= 10, true);
  assert.equal(result.accepted, false);
  assert.equal(
    result.page.relevance.genericCombinationMatches.some(
      ({ terms }) => terms.includes('500') && terms.includes('api')
    ),
    true
  );
  assert.deepEqual(result.page.relevance.meaningfulTechnicalTitleMatches, []);
  assert.match(
    result.page.relevance.reasons.join(' '),
    /Domain-specific runbook not qualified: missing incident-domain match/
  );
  assert.match(
    result.page.relevance.reasons.join(' '),
    /Generic operational terms alone are insufficient/
  );
});

test('generic 500, API, requests and errors do not qualify a page', () => {
  const body =
    '500 API requests and deployment errors are recorded in the synchronization system.';
  const result = rank(
    'Dashloop Synchronization Architecture',
    body
  );
  const withoutCombinations = scoreConfluencePage(
    { title: 'Dashloop Synchronization Architecture' },
    { ...incidentSignals, combinations: [] },
    body
  );

  assert.equal(result.accepted, false);
  assert.deepEqual(result.page.relevance.combinationMatches, []);
  assert.equal(result.score, withoutCombinations.score);
  assert.deepEqual(
    result.page.relevance.genericCombinationMatches.map(({ terms }) => terms),
    [
      ['500', 'api'],
      ['api', 'errors'],
      ['deployment', 'errors'],
      ['api', 'deployment'],
    ]
  );
});

test('accepts API 5xx runbooks with substantive investigation steps', () => {
  const result = rank(
    'API 5xx Troubleshooting',
    'Investigate HTTP 500 responses after a deployment regression. Compare upstream and downstream responses, correlate request IDs with trace IDs, and verify retry policies and timeouts.'
  );

  assert.equal(result.accepted, true);
  assert.equal(result.page.relevance.errorCodeMatches.length > 0, true);
  assert.deepEqual(result.page.relevance.meaningfulTechnicalTitleMatches, [
    'api + 5xx',
  ]);
  assert.equal(
    result.page.relevance.substantiveTechnicalContextMatches.length >= 3,
    true
  );
});

test('accepts authentication HTTP 401 runbooks with concrete token and configuration investigation', () => {
  const result = rank(
    'Authentication API HTTP 401 Troubleshooting Runbook',
    'After the configuration update, verify token signature, issuer, audience, expiry and claims. Compare and inspect authentication configuration; validate authentication keys and secrets. Investigate login failures, verify credentials, and inspect identity provider settings and token validation settings.',
    authenticationSignals
  );

  assert.equal(result.accepted, true);
  assert.equal(result.page.relevance.domainMatches.length, 0);
  assert.equal(result.page.relevance.errorCodeMatches.length > 0, true);
  assert.equal(
    result.page.relevance.substantiveTechnicalContextMatches.some(
      ({ target }) => target === 'token signature'
    ),
    true
  );
  assert.equal(
    result.page.relevance.substantiveTechnicalContextMatches.some(
      ({ target }) => target === 'authentication configuration'
    ),
    true
  );
  assert.equal(
    result.page.relevance.substantiveTechnicalContextMatches.some(
      ({ target }) => target === 'login failures'
    ),
    true
  );
  assert.deepEqual(result.page.relevance.evidenceRules, [
    'general technical runbook',
  ]);
});

test('rejects generic authentication HTTP 401 pages with only operational terms', () => {
  const result = rank(
    'Authentication API HTTP 401 Troubleshooting Runbook',
    'Authentication APIs report HTTP 401 responses. Review logs, logging and monitoring dashboards; troubleshooting and investigation procedures are documented.',
    authenticationSignals
  );

  assert.equal(result.accepted, false);
  assert.equal(result.page.relevance.meaningfulTechnicalTitleMatches.length > 0, true);
  assert.equal(result.page.relevance.errorCodeMatches.length > 0, true);
  assert.equal(
    result.page.relevance.substantiveTechnicalContextMatches.length,
    0
  );
  assert.deepEqual(result.page.relevance.evidenceRules, []);
});

test('accepts billing health runbook with live domain/error/corroborating evidence', () => {
  const result = rank(
    'RB - Billing Health Monitoring',
    'Payment billing health for test deployment: some payment requests are failing with HTTP 500 errors. Logging, troubleshooting, diagnose the issue, monitor recovery, and follow the runbook.'
  );

  assert.equal(result.accepted, true);
  assert.equal(result.page.relevance.domainMatches.length > 0, true);
  assert.equal(result.page.relevance.apiMatches.length, 0);
  assert.equal(
    result.page.relevance.substantiveTechnicalContextMatches.length,
    0
  );
  assert.deepEqual(result.page.relevance.evidenceRules, [
    'domain-specific runbook',
  ]);
  assert.match(
    result.page.relevance.reasons.join(' '),
    /Domain-specific runbook qualified/
  );
});

test('rejects billing content with no matching error or troubleshooting evidence', () => {
  const result = rank(
    'RB - Billing Health Monitoring',
    'Payment transactions and billing dashboards monitor health after deployment.'
  );

  assert.equal(result.accepted, false);
  assert.equal(result.page.relevance.domainMatches.length > 0, true);
  assert.equal(result.page.relevance.errorCodeMatches.length, 0);
  assert.equal(result.page.relevance.domainRunbookSignals.length, 0);
  assert.match(
    result.page.relevance.reasons.join(' '),
    /Domain-specific runbook not qualified/
  );
  assert.match(
    result.page.relevance.reasons.join(' '),
    /General technical runbook not qualified/
  );
  assert.equal(
    result.page.relevance.substantiveTechnicalContextMatches.length,
    0
  );
});

test('continues rejecting unrelated HR, payroll and stock pages', () => {
  const unrelatedPages = [
    ['Perks and Benefits', 'HR benefits include enrollment options.'],
    ['Payroll Enrollment Guide', 'Payroll and salary administration procedures.'],
    ['Stock Central FAQs', 'Stock and equity FAQs for employees.'],
  ];

  for (const [title, body] of unrelatedPages) {
    assert.equal(rank(title, body).accepted, false, `${title} should be rejected`);
  }
});
