import assert from 'node:assert/strict';
import test from 'node:test';
import { scoreCombinationMatches } from '../src/frontend/main-ui-kit/confluence-ranking.js';
import {
  getSafeConfluenceDiagnostics,
  isDevelopmentForgeEnvironment,
  logConfluenceStage,
} from '../src/frontend/main-ui-kit/confluence-diagnostics.js';

test('reversed term pairs receive only one body combination bonus', () => {
  const result = scoreCombinationMatches(
    [
      { terms: ['payment', 'api'], weight: 8 },
      { terms: ['api', 'payment'], weight: 8 },
    ],
    () => false,
    () => true
  );

  assert.equal(result.score, 5);
  assert.deepEqual(result.matches, [
    { terms: ['api', 'payment'], location: 'body' },
  ]);
});

test('diagnostic logging is enabled only for Forge development', () => {
  assert.equal(isDevelopmentForgeEnvironment('DEVELOPMENT'), true);
  assert.equal(isDevelopmentForgeEnvironment('STAGING'), false);
  assert.equal(isDevelopmentForgeEnvironment('PRODUCTION'), false);
});

test('stage logs are development-only and contain only fixed safe messages', () => {
  const messages = [];
  const writeLog = (message) => messages.push(message);

  logConfluenceStage('load-started', 'DEVELOPMENT', writeLog);
  logConfluenceStage('search-started', 'PRODUCTION', writeLog);
  logConfluenceStage('private-value', 'DEVELOPMENT', writeLog);

  assert.deepEqual(messages, ['[OpsPilot] Confluence load started']);
});

test('diagnostic output includes only approved relevance fields', () => {
  const [diagnostic] = getSafeConfluenceDiagnostics({
    candidates: [{
      title: 'Payment API guide',
      score: 18,
      threshold: 10,
      titleMatches: ['payment', 'api'],
      bodyMatches: ['deployment'],
      phraseMatches: [{ phrase: 'payment api', location: 'title' }],
      combinationMatches: [{ terms: ['payment', 'deployment'], location: 'body' }],
      meaningfulTechnicalTitleMatches: ['api + 5xx'],
      substantiveTechnicalContextMatches: [{ action: 'inspect', target: 'upstream' }],
      topicPenalties: [],
      domainRunbookSignals: [],
      corroboratingContextMatches: [],
      accepted: true,
      reasons: ['Exact phrase in title'],
      body: 'private page contents',
      url: 'https://example.atlassian.net/private',
      accountId: 'private-account',
    }],
  });

  assert.deepEqual(Object.keys(diagnostic).sort(), [
    'accepted',
    'actionableContextMatches',
    'apiMatches',
    'bodyMatches',
    'corroboratingContextMatches',
    'domainMatches',
    'domainRunbookSignals',
    'errorCodeMatches',
    'evidenceRules',
    'exactPhraseMatches',
    'genericCombinationMatches',
    'genericTermMatches',
    'meaningfulTechnicalTitleMatches',
    'minimumThreshold',
    'operationalContextMatches',
    'reasons',
    'score',
    'substantiveTechnicalContextMatches',
    'technicalCombinations',
    'technicalPhraseMatches',
    'title',
    'titleMatches',
    'topicPenalties',
  ]);
});
