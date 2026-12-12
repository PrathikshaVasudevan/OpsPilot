const isRecord = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const getString = (value, property) => {
  const result = isRecord(value) ? value[property] : undefined;
  return typeof result === 'string' && result.trim() ? result.trim() : '';
};

export const extractAdfText = (document, maxLength = Number.POSITIVE_INFINITY) => {
  if (typeof document === 'string') {
    return document.trim().slice(0, maxLength);
  }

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

const truncate = (value, maxLength = 280) =>
  value.length > maxLength
    ? `${value.slice(0, maxLength).trimEnd()}...`
    : value;

const getIssueDescription = (issue) =>
  extractAdfText(
    isRecord(issue?.fields)
      ? issue.fields.description
      : isRecord(issue)
        ? issue.description
        : undefined
  );

const getIssueSummary = (issue) =>
  getString(isRecord(issue?.fields) ? issue.fields : issue, 'summary');

const getIssueKey = (issue) =>
  getString(issue, 'key');

const getIssueUrl = (issue, siteUrl) => {
  const explicitUrl =
    getString(issue, 'browseUrl') ||
    getString(issue, 'url');
  if (
    explicitUrl &&
    !/\/rest\/api\/(?:2|3)\/issue\/[^/?]+(?:\?|$)/i.test(explicitUrl)
  ) {
    try {
      const explicit = new URL(explicitUrl);
      const siteOrigin = siteUrl ? new URL(siteUrl).origin : '';
      if (
        !siteOrigin ||
        explicit.origin === siteOrigin ||
        explicit.origin === 'https://api.atlassian.com'
      ) {
        return siteOrigin && explicit.origin === 'https://api.atlassian.com'
          ? `${siteOrigin}/browse/${encodeURIComponent(getIssueKey(issue))}`
          : explicitUrl;
      }
    } catch {
      return '';
    }
  }

  const selfUrl = getString(issue, 'self');
  const issueKey = getIssueKey(issue);
  if (!issueKey) {
    return '';
  }

  const candidates = [siteUrl, selfUrl];
  for (const candidate of candidates) {
    if (!candidate) {
      continue;
    }

    try {
      const url = new URL(candidate);
      return `${url.origin}/browse/${encodeURIComponent(issueKey)}`;
    } catch {
      // Continue to the next available identifier.
    }
  }

  return '';
};

const getCommentUrl = (issue, comment, siteUrl) => {
  const issueUrl = getIssueUrl(issue, siteUrl);
  const commentId = getString(comment, 'id');
  if (!issueUrl || !commentId) {
    return issueUrl;
  }

  return `${issueUrl}?focusedCommentId=${encodeURIComponent(commentId)}`;
};

const getCommentText = (comment) =>
  extractAdfText(isRecord(comment) ? comment.body : undefined);

const getCommentAuthor = (comment) =>
  getString(isRecord(comment?.author) ? comment.author : {}, 'displayName');

const getCommentDate = (comment) =>
  getString(comment, 'created');

const getSourceId = (type, id) => `${type}:${id}`;

const createSource = ({ id, type, title, url, excerpt }) => ({
  id,
  type,
  title,
  url,
  excerpt: truncate(excerpt),
});

const getIncidentText = (issue, comments) =>
  [
    getIssueSummary(issue),
    getIssueDescription(issue),
    ...comments.map(getCommentText),
  ]
    .filter(Boolean)
    .join(' ')
    .normalize('NFKC');

const getErrorCodes = (text) =>
  Array.from(new Set(text.match(/\b[45]\d\d\b/g) || [])).sort();

const getAffectedService = (text) => {
  const match = text.match(
    /\b([A-Za-z][A-Za-z0-9]*(?:\s+[A-Za-z][A-Za-z0-9]*){0,2}\s+(?:API|Service))\b/i
  );
  return match ? match[1] : '';
};

const getDeploymentClues = (text) => {
  const clues = [];
  const patterns = [
    ['deployment', /\b(?:deployment|deploy|deployed)\b/i],
    ['release', /\brelease\b/i],
    ['configuration update', /\b(?:configuration|config)\s+(?:update|change|update)\b/i],
  ];

  for (const [label, pattern] of patterns) {
    if (pattern.test(text)) {
      clues.push(label);
    }
  }

  return clues;
};

const getSymptoms = (text) => {
  const symptoms = [];
  const patterns = [
    ['HTTP 500', /\bHTTP\s*500\b/i],
    ['HTTP 401', /\bHTTP\s*401\b/i],
    ['5xx', /\b5xx\b/i],
    ['401', /\b401\b/i],
  ];

  for (const [label, pattern] of patterns) {
    if (pattern.test(text)) {
      symptoms.push(label);
    }
  }

  return symptoms;
};

const getTimelineClues = (comments) =>
  comments
    .map((comment) => {
      const text = getCommentText(comment);
      if (!text) {
        return null;
      }

      return {
        date: getCommentDate(comment),
        author: getCommentAuthor(comment),
        excerpt: truncate(text),
        sourceId: getSourceId('jira-comment', getString(comment, 'id')),
      };
    })
    .filter(Boolean);

const getRelatedIssues = (linkedIssues, siteUrl) =>
  linkedIssues
    .map((linkedIssue) => ({
      key: getIssueKey(linkedIssue),
      summary: getIssueSummary(linkedIssue),
      status:
        getString(
          isRecord(linkedIssue?.fields?.status)
            ? linkedIssue.fields.status
            : {},
          'name'
        ) || getString(linkedIssue, 'status'),
      relationship:
        getString(linkedIssue, 'relationship') || 'Related to',
      url: getIssueUrl(linkedIssue, siteUrl),
      sourceId: getSourceId('jira-issue', getIssueKey(linkedIssue)),
    }))
    .filter((issue) => issue.key);

const getEvidenceSources = (issue, comments, confluencePages, siteUrl) => {
  const issueKey = getIssueKey(issue);
  const issueUrl = getIssueUrl(issue, siteUrl);
  const sources = [];

  if (issueKey) {
    sources.push(
      createSource({
        id: getSourceId('jira-issue', issueKey),
        type: 'jira',
        title: `${issueKey}: ${getIssueSummary(issue) || 'Jira issue'}`,
        url: issueUrl,
        excerpt: getIssueDescription(issue),
      })
    );
  }

  for (const comment of comments) {
    const commentId = getString(comment, 'id');
    const text = getCommentText(comment);
    if (!commentId || !text) {
      continue;
    }

    sources.push(
      createSource({
        id: getSourceId('jira-comment', commentId),
        type: 'jira-comment',
        title: `Comment ${commentId}${getCommentAuthor(comment) ? ` by ${getCommentAuthor(comment)}` : ''}`,
        url: getCommentUrl(issue, comment, siteUrl),
        excerpt: text,
      })
    );
  }

  for (const page of confluencePages) {
    const pageId = getString(page, 'id');
    if (!pageId) {
      continue;
    }

    sources.push(
      createSource({
        id: getSourceId('confluence-page', pageId),
        type: 'confluence',
        title: getString(page, 'title') || 'Confluence page',
        url: getString(page, 'url'),
        excerpt: getString(page, 'preview'),
      })
    );
  }

  return sources;
};

const createHypothesis = ({
  title,
  explanation,
  supportingEvidence,
  missingEvidence,
  confidence,
  confidenceReason,
  confirmationSteps,
}) => ({
  title,
  explanation,
  supportingEvidence,
  contradictingOrMissingEvidence: missingEvidence,
  confidence,
  confidenceReason,
  confirmationSteps,
});

const hasText = (text, patterns) =>
  patterns.some((pattern) => pattern.test(text));

export const buildIncidentInvestigation = ({
  issue,
  comments = [],
  linkedIssues = [],
  confluencePages = [],
  siteUrl = '',
} = {}) => {
  const issueKey = getIssueKey(issue);
  const issueSummary = getIssueSummary(issue);
  const issueDescription = getIssueDescription(issue);
  const incidentText = getIncidentText(issue, comments);
  const errorCodes = getErrorCodes(incidentText);
  const symptoms = getSymptoms(incidentText);
  const deploymentClues = getDeploymentClues(incidentText);
  const affectedService = getAffectedService(incidentText);
  const timelineClues = getTimelineClues(comments);
  const relatedIssues = getRelatedIssues(linkedIssues, siteUrl);
  const evidenceSources = getEvidenceSources(
    issue,
    comments,
    confluencePages,
    siteUrl
  );
  const sourceIds = new Set(evidenceSources.map((source) => source.id));
  const issueSourceId = getSourceId('jira-issue', issueKey);
  const commentSourceIds = comments
    .map((comment) => getSourceId('jira-comment', getString(comment, 'id')))
    .filter((id) => sourceIds.has(id));
  const confluenceSourceIds = confluencePages
    .map((page) => getSourceId('confluence-page', getString(page, 'id')))
    .filter((id) => sourceIds.has(id));
  const hypothesisEvidence = [
    ...(sourceIds.has(issueSourceId) ? [issueSourceId] : []),
    ...commentSourceIds,
    ...confluenceSourceIds,
  ];
  const hypotheses = [];
  const isServerError = errorCodes.some((code) => code.startsWith('5'));
  const isAuthError = errorCodes.includes('401') || symptoms.includes('HTTP 401');
  const hasDeploymentEvidence = deploymentClues.length > 0;
  const hasAuthEvidence = hasText(incidentText, [
    /\bauthentication\b/i,
    /\btoken\b/i,
    /\bconfiguration\b/i,
    /\bsigning key\b/i,
    /\bissuer\b/i,
    /\baudience\b/i,
  ]);

  if (isServerError && hasDeploymentEvidence) {
    const serviceLabel = affectedService || 'The affected service';
    const confidence =
      hypothesisEvidence.length >= 3 ? 'medium' : 'low';
    const confidenceReason =
      confidence === 'medium'
        ? 'The incident and available sources describe both a 5xx symptom and deployment context, but no direct causal evidence was returned.'
        : 'Only limited incident evidence was available, so the deployment relationship remains a low-confidence hypothesis.';
    hypotheses.push(
      createHypothesis({
        title: `A deployment regression may have changed ${serviceLabel} behavior`,
        explanation:
          'The incident text associates an HTTP 5xx failure with a deployment or release. This supports a deployment regression hypothesis, but it does not confirm a root cause.',
        supportingEvidence: hypothesisEvidence,
        missingEvidence: [
          'No deployment diff, service logs, metrics, or rollback result was returned.',
        ],
        confidence,
        confidenceReason,
        confirmationSteps: [
          'Compare the current deployment with the previous known-good deployment.',
          'Inspect service logs and request IDs around the first failing request.',
          'Check upstream dependencies and retry or timeout behavior.',
          'Verify the proposed fix and monitor recovery.',
        ],
      })
    );
  }

  if (isAuthError && hasAuthEvidence) {
    const confidence =
      hypothesisEvidence.length >= 3 ? 'medium' : 'low';
    const confidenceReason =
      confidence === 'medium'
        ? 'The incident and available sources describe both HTTP 401 and authentication configuration context, but direct validation evidence is missing.'
        : 'Only limited incident evidence was available, so the configuration/token-validation relationship remains a low-confidence hypothesis.';
    hypotheses.push(
      createHypothesis({
        title: 'Authentication configuration or token validation may have changed',
        explanation:
          'The incident describes HTTP 401 responses alongside authentication, token, or configuration context. This supports a configuration/token-validation hypothesis, but does not confirm it.',
        supportingEvidence: hypothesisEvidence,
        missingEvidence: [
          'No token validation logs, configuration values, signing-key checks, or identity-provider result was returned.',
        ],
        confidence,
        confidenceReason,
        confirmationSteps: [
          'Inspect authentication configuration and token validation settings.',
          'Check token signature, issuer, audience, expiry, and claims.',
          'Compare the current configuration with the previous known-good configuration.',
          'Verify credentials and identity-provider settings.',
          'Verify the proposed fix and monitor authentication failures.',
        ],
      })
    );
  }

  const checklist = [];
  if (isServerError) {
    checklist.push(
      'Inspect the affected service logs for the first failing request and request IDs.',
      'Compare the current and previous deployment, configuration, and environment variables.',
      'Check upstream and downstream dependencies, retries, and timeouts.',
      'Verify the proposed fix and monitor recovery.'
    );
  }
  if (isAuthError) {
    checklist.push(
      'Inspect authentication configuration and token validation settings.',
      'Compare the current configuration with the previous known-good configuration.',
      'Check token signature, issuer, audience, expiry, and claims.',
      'Verify credentials and identity-provider settings.',
      'Verify the proposed fix and monitor authentication failures.'
    );
  }
  if (!checklist.length) {
    checklist.push(
      'Confirm the incident symptoms and timeline from Jira evidence.',
      'Identify the affected service and collect the missing logs or deployment context.',
      'Test one evidence-backed hypothesis at a time.'
    );
  }

  const confirmedFacts = [];
  if (issueKey && issueSummary) {
    confirmedFacts.push({
      claim: `${issueKey} is summarized as "${issueSummary}".`,
      sourceIds: sourceIds.has(issueSourceId) ? [issueSourceId] : [],
    });
  }
  if (errorCodes.length) {
    confirmedFacts.push({
      claim: `The available incident text mentions HTTP error code(s): ${errorCodes.join(', ')}.`,
      sourceIds: hypothesisEvidence,
    });
  }

  const unknowns = [
    'The root cause has not been confirmed by the available evidence.',
  ];
  if (!hasDeploymentEvidence && isServerError) {
    unknowns.push('No deployment or release clue was returned for the 5xx incident.');
  }
  if (!hasAuthEvidence && isAuthError) {
    unknowns.push('No authentication configuration or token clue was returned for the 401 incident.');
  }

  return {
    incident: {
      issueKey,
      summary: issueSummary,
      affectedService,
      errorCodes,
      symptoms,
      deploymentClues,
      timelineClues,
      relatedIssues,
      description: truncate(issueDescription),
    },
    hypotheses,
    checklist,
    evidence: {
      confirmedFacts,
      sources: evidenceSources,
      unknowns,
    },
  };
};
