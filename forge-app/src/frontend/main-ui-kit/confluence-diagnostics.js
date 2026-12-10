const CONFLUENCE_STAGE_MESSAGES = {
  'load-started': 'Confluence load started',
  'search-started': 'Confluence search started',
  'search-skipped-no-terms': 'Confluence search skipped: no searchable terms',
  'in-flight-request-reused': 'Confluence search reused an in-flight request',
  'search-completed': 'Confluence search completed',
  'candidate-scoring-completed': 'Confluence candidate scoring completed',
  'diagnostics-emitted': 'Confluence relevance diagnostics emitted',
  'load-failed': 'Confluence load failed',
};

export const isDevelopmentForgeEnvironment = (environmentType) =>
  environmentType === 'DEVELOPMENT';

export const logConfluenceStage = (
  stage,
  environmentType,
  writeLog = console.info
) => {
  const message = CONFLUENCE_STAGE_MESSAGES[stage];
  if (isDevelopmentForgeEnvironment(environmentType) && message) {
    writeLog(`[OpsPilot] ${message}`);
  }
};

export const getSafeConfluenceDiagnostics = (diagnostics) =>
  (Array.isArray(diagnostics?.candidates) ? diagnostics.candidates : []).map(
    (candidate) => ({
      title: candidate.title,
      score: candidate.score,
      minimumThreshold: candidate.threshold,
      titleMatches: candidate.titleMatches,
      bodyMatches: candidate.bodyMatches,
      genericTermMatches: candidate.genericTermMatches,
      exactPhraseMatches: candidate.phraseMatches,
      technicalPhraseMatches: candidate.technicalPhraseMatches,
      technicalCombinations: candidate.combinationMatches,
      genericCombinationMatches: candidate.genericCombinationMatches,
      domainMatches: candidate.domainMatches,
      operationalContextMatches: candidate.operationalContextMatches,
      actionableContextMatches: candidate.actionableContextMatches,
      domainRunbookSignals: candidate.domainRunbookSignals,
      corroboratingContextMatches: candidate.corroboratingContextMatches,
      errorCodeMatches: candidate.errorCodeMatches,
      apiMatches: candidate.apiMatches,
      meaningfulTechnicalTitleMatches: candidate.meaningfulTechnicalTitleMatches,
      substantiveTechnicalContextMatches:
        candidate.substantiveTechnicalContextMatches,
      topicPenalties: candidate.topicPenalties,
      evidenceRules: candidate.evidenceRules,
      accepted: candidate.accepted,
      reasons: candidate.reasons,
    })
  );
