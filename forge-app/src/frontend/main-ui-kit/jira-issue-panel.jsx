
import React from 'react';
import ForgeReconciler, {
  AdfRenderer,
  Box,
  Heading,
  Inline,
  Link,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
} from '@forge/react';
import { requestConfluence, requestJira, view } from '@forge/bridge';
import { loadConfluenceContext } from './confluence-context';
import {
  getSafeConfluenceDiagnostics,
  isDevelopmentForgeEnvironment,
  logConfluenceStage,
} from './confluence-diagnostics';
import { buildIncidentInvestigation } from './incident-investigation';

const isRecord = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const getOptionalText = (value, property, fallback) => {
  const text = isRecord(value) ? value[property] : undefined;
  return typeof text === 'string' && text.trim() ? text : fallback;
};

const hasAdfContent = (value) =>
  isRecord(value) &&
  value.type === 'doc' &&
  Array.isArray(value.content) &&
  value.content.length > 0;

const getIssueBrowseUrl = (issue, siteUrl) => {
  const explicitUrl =
    getOptionalText(issue, 'browseUrl', '') ||
    getOptionalText(issue, 'url', '');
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
          ? `${siteOrigin}/browse/${encodeURIComponent(issueKey)}`
          : explicitUrl;
      }
    } catch {
      return '';
    }
  }

  const selfUrl = getOptionalText(issue, 'self', '');
  const issueKey = getOptionalText(issue, 'key', '');
  const candidates = [siteUrl, selfUrl];

  for (const candidate of candidates) {
    if (!candidate || !issueKey) {
      continue;
    }

    try {
      const url = new URL(candidate);
      return `${url.origin}/browse/${encodeURIComponent(issueKey)}`;
    } catch {
      // Continue to the next trusted site URL.
    }
  }

  return '';
};

const getRelatedIssues = (issueLinks, siteUrl) => {
  if (!Array.isArray(issueLinks)) {
    return [];
  }

  return issueLinks.flatMap((link, index) => {
    if (!isRecord(link)) {
      return [];
    }

    const type = isRecord(link.type) ? link.type : {};

    return [
      ['inwardIssue', 'inward'],
      ['outwardIssue', 'outward'],
    ].flatMap(([issueField, direction]) => {
      const linkedIssue = link[issueField];
      if (
        !isRecord(linkedIssue) ||
        typeof linkedIssue.key !== 'string' ||
        !linkedIssue.key.trim()
      ) {
        return [];
      }

      const fields = isRecord(linkedIssue.fields) ? linkedIssue.fields : {};
      return [
        {
          id: `${index}-${direction}-${linkedIssue.key}`,
          key: linkedIssue.key,
          summary: getOptionalText(fields, 'summary', 'Summary unavailable'),
          status: getOptionalText(fields.status, 'name', 'Unknown status'),
          relationship: getOptionalText(
            type,
            direction,
            getOptionalText(type, 'name', 'Related to')
          ),
          url: getIssueBrowseUrl(linkedIssue, siteUrl),
        },
      ];
    });
  });
};

const formatCommentDate = (value) => {
  if (typeof value !== 'string') {
    return 'Date unavailable';
  }

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Date unavailable' : date.toLocaleString();
};

const logPanelStartup = (environmentType) => {
  if (isDevelopmentForgeEnvironment(environmentType)) {
    console.info('[OpsPilot] Jira issue panel bundle loaded');
  }
};

const logConfluenceDiagnostics = (diagnostics, environmentType) => {
  if (!isDevelopmentForgeEnvironment(environmentType)) {
    return;
  }

  console.info(
    '[OpsPilot] Confluence relevance diagnostics',
    getSafeConfluenceDiagnostics(diagnostics)
  );
};

const App = () => {
  const [issueState, setIssueState] = React.useState({ status: 'loading' });
  const [commentsState, setCommentsState] = React.useState({ status: 'loading' });
  const [relatedState, setRelatedState] = React.useState({ status: 'loading' });
  const [confluenceState, setConfluenceState] = React.useState({
    status: 'loading',
  });

  React.useEffect(() => {
    let isCurrent = true;
    let generation = 0;
    let contextCheckTimer = null;
    let activeIssueKey = null;
    let contextLoadStarted = false;
    let contextCheckInFlight = false;
    let startupLogged = false;

    const loadConfluence = async (
      issue,
      siteUrl,
      accountId,
      environmentType,
      requestGeneration
    ) => {
      try {
        logConfluenceStage('load-started', environmentType);
        const result = await loadConfluenceContext(
          issue,
          siteUrl,
          accountId,
          environmentType,
          requestConfluence
        );
        if (!isCurrent || generation !== requestGeneration) {
          return;
        }

        logConfluenceDiagnostics(result.diagnostics, environmentType);
        logConfluenceStage('diagnostics-emitted', environmentType);
        const pages = isDevelopmentForgeEnvironment(environmentType)
          ? result.pages
          : result.pages.map((page) => {
              const safePage = { ...page };
              delete safePage.relevance;
              return safePage;
            });
        const diagnosticState = isDevelopmentForgeEnvironment(environmentType)
          ? { diagnostics: result.diagnostics }
          : {};

        if (!result.pages.length) {
          setConfluenceState({
            status: 'empty',
            message: result.keywords.length
              ? 'No matching Confluence pages were found.'
              : 'No searchable keywords were found in this issue.',
            ...diagnosticState,
          });
          return;
        }

        setConfluenceState({
          status: 'success',
          pages,
          ...diagnosticState,
        });
      } catch (error) {
        if (!isCurrent || generation !== requestGeneration) {
          return;
        }
        logConfluenceStage('load-failed', environmentType);
        setConfluenceState({
          status: 'error',
          message:
            error instanceof Error
              ? error.message
              : 'An unexpected error occurred while searching Confluence.',
        });
      }
    };

    const loadIssue = async (
      issueKey,
      siteUrl,
      accountId,
      environmentType,
      requestGeneration
    ) => {
      try {
        const response = await requestJira(
          `/rest/api/3/issue/${encodeURIComponent(issueKey)}?fields=summary,description,status,priority,assignee,reporter,issuelinks`
        );

        if (!response.ok) {
          throw new Error(`Jira returned HTTP ${response.status}.`);
        }

        const issue = await response.json();
        if (
          !isRecord(issue) ||
          typeof issue.key !== 'string' ||
          !issue.key.trim() ||
          !isRecord(issue.fields)
        ) {
          throw new Error(
            'Jira returned an unexpected issue response. Refresh the panel and try again.'
          );
        }

        if (
          issue.key !== issueKey ||
          !isCurrent ||
          generation !== requestGeneration
        ) {
          return;
        }

        if (isCurrent && generation === requestGeneration) {
          setIssueState({ status: 'success', issue, siteUrl });
          const issues = getRelatedIssues(issue.fields.issuelinks, siteUrl);
          setRelatedState(
            issues.length
              ? { status: 'success', issues }
              : { status: 'empty' }
          );
          void loadConfluence(
            issue,
            siteUrl,
            accountId,
            environmentType,
            requestGeneration
          );
        }
      } catch (error) {
        if (isCurrent && generation === requestGeneration) {
          setIssueState({
            status: 'error',
            message:
              error instanceof Error
                ? error.message
                : 'An unexpected error occurred while loading this issue.',
          });
          setRelatedState({
            status: 'error',
            message: 'Related issues could not be loaded because issue details were unavailable.',
          });
          setConfluenceState({
            status: 'error',
            message: 'Confluence search requires the current Jira issue details.',
          });
        }
      }
    };

    const loadComments = async (issueKey, requestGeneration) => {
      try {
        const response = await requestJira(
          `/rest/api/3/issue/${encodeURIComponent(issueKey)}/comment?startAt=0&maxResults=10&orderBy=-created`
        );

        if (!response.ok) {
          throw new Error(`Jira returned HTTP ${response.status}.`);
        }

        const data = await response.json();
        if (
          !isRecord(data) ||
          !Array.isArray(data.comments) ||
          data.comments.some((comment) => !isRecord(comment))
        ) {
          throw new Error(
            'Jira returned an unexpected comments response. Refresh the panel and try again.'
          );
        }

        const comments = data.comments.slice(0, 10);
        const total =
          typeof data.total === 'number' &&
          Number.isFinite(data.total) &&
          data.total >= 0
            ? data.total
            : comments.length;

        if (isCurrent && generation === requestGeneration) {
          setCommentsState(
            comments.length
              ? { status: 'success', comments, total }
              : { status: 'empty' }
          );
        }
      } catch (error) {
        if (isCurrent && generation === requestGeneration) {
          setCommentsState({
            status: 'error',
            message:
              error instanceof Error
                ? error.message
                : 'An unexpected error occurred while loading comments.',
          });
        }
      }
    };

    const resetAndLoadIssueContext = async () => {
      if (contextCheckInFlight) {
        return;
      }
      contextCheckInFlight = true;

      try {
        const context = await view.getContext();
        const issueKey = context.extension?.issue?.key;

        if (!isCurrent) {
          return;
        }
        if (!startupLogged) {
          logPanelStartup(context.environmentType);
          startupLogged = true;
        }

        if (typeof issueKey !== 'string' || !issueKey.trim()) {
          if (activeIssueKey !== null || !contextLoadStarted) {
            generation += 1;
            activeIssueKey = null;
            setIssueState({ status: 'empty' });
            setCommentsState({ status: 'empty' });
            setRelatedState({ status: 'empty' });
            setConfluenceState({
              status: 'empty',
              message: 'Open this panel from a Jira issue to search Confluence.',
            });
          }
          contextLoadStarted = true;
          return;
        }

        const normalizedIssueKey = issueKey.trim();
        if (activeIssueKey === normalizedIssueKey) {
          contextLoadStarted = true;
          return;
        }

        activeIssueKey = normalizedIssueKey;
        generation += 1;
        const requestGeneration = generation;
        setIssueState({ status: 'loading' });
        setCommentsState({ status: 'loading' });
        setRelatedState({ status: 'loading' });
        setConfluenceState({ status: 'loading' });
        contextLoadStarted = true;

        await Promise.all([
          loadIssue(
            normalizedIssueKey,
            context.siteUrl,
            context.accountId,
            context.environmentType,
            requestGeneration
          ),
          loadComments(normalizedIssueKey, requestGeneration),
        ]);
      } catch (error) {
        if (isCurrent && !contextLoadStarted) {
          generation += 1;
          activeIssueKey = null;
          const message =
            error instanceof Error
              ? error.message
              : 'An unexpected error occurred while loading this issue.';
          setIssueState({ status: 'error', message });
          setCommentsState({ status: 'error', message });
          setRelatedState({
            status: 'error',
            message: 'Related issues could not be loaded because issue details were unavailable.',
          });
          setConfluenceState({
            status: 'error',
            message: 'The current Jira issue context could not be loaded.',
          });
        }
      } finally {
        contextCheckInFlight = false;
      }
    };

    void resetAndLoadIssueContext();
    contextCheckTimer = window.setInterval(() => {
      if (!contextLoadStarted) {
        return;
      }
      void resetAndLoadIssueContext();
    }, 1000);

    return () => {
      isCurrent = false;
      generation += 1;
      if (contextCheckTimer !== null) {
        window.clearInterval(contextCheckTimer);
      }
    };
  }, []);

  const renderIssueState = () => {
    if (issueState.status === 'loading') {
      return (
        <Inline space="space.100" alignBlock="center">
          <Spinner />
          <Text>Loading issue details...</Text>
        </Inline>
      );
    }

    if (issueState.status === 'empty') {
      return (
        <SectionMessage appearance="info" title="No Jira issue found">
          <Text>Open this panel from a Jira issue to view its context.</Text>
        </SectionMessage>
      );
    }

    if (issueState.status === 'error') {
      return (
        <SectionMessage appearance="error" title="Could not load this issue">
          <Text>{issueState.message}</Text>
          <Text>
            Confirm you have permission to view this issue and that the app has
            been granted its Jira read scope.
          </Text>
        </SectionMessage>
      );
    }

    const { issue } = issueState;
    const { fields } = issue;
    const description = fields.description;
    const descriptionText =
      typeof description === 'string' ? description.trim() : '';

    return (
      <Stack space="space.200">
        <Box>
          <Text>{issue.key}</Text>
          <Heading size="medium">
            {getOptionalText(fields, 'summary', 'No summary provided')}
          </Heading>
        </Box>

        <Inline space="space.100" shouldWrap>
          <Lozenge>
            {getOptionalText(fields.status, 'name', 'Unknown status')}
          </Lozenge>
          <Lozenge>
            {getOptionalText(fields.priority, 'name', 'No priority')}
          </Lozenge>
        </Inline>

        <Box>
          <Heading size="small">Description</Heading>
          {hasAdfContent(description) ? (
            <AdfRenderer document={description} />
          ) : descriptionText ? (
            <Text>{descriptionText}</Text>
          ) : (
            <Text>No description provided.</Text>
          )}
        </Box>

        <Box>
          <Heading size="small">People</Heading>
          <Stack space="space.100">
            <Text>
              Assignee: {getOptionalText(fields.assignee, 'displayName', 'Unassigned')}
            </Text>
            <Text>
              Reporter:{' '}
              {getOptionalText(fields.reporter, 'displayName', 'Not available')}
            </Text>
          </Stack>
        </Box>
      </Stack>
    );
  };

  const renderCommentsState = () => {
    if (commentsState.status === 'loading') {
      return (
        <Inline space="space.100" alignBlock="center">
          <Spinner />
          <Text>Loading recent comments...</Text>
        </Inline>
      );
    }

    if (commentsState.status === 'empty') {
      return <Text>No comments on this issue.</Text>;
    }

    if (commentsState.status === 'error') {
      return (
        <SectionMessage appearance="error" title="Could not load comments">
          <Text>{commentsState.message}</Text>
        </SectionMessage>
      );
    }

    return (
      <Stack space="space.200">
        {commentsState.total > commentsState.comments.length && (
          <Text>
            Showing the {commentsState.comments.length} most recent of{' '}
            {commentsState.total} comments.
          </Text>
        )}
        {commentsState.comments.map((comment, index) => {
          const commentKey =
            typeof comment.id === 'string' || typeof comment.id === 'number'
              ? comment.id
              : index;
          const body = comment.body;

          return (
            <Box key={commentKey}>
              <Heading size="xsmall">
                {getOptionalText(comment.author, 'displayName', 'Unknown author')}
              </Heading>
              <Text>{formatCommentDate(comment.created)}</Text>
              {hasAdfContent(body) ? (
                <AdfRenderer document={body} />
              ) : typeof body === 'string' && body.trim() ? (
                <Text>{body.trim()}</Text>
              ) : (
                <Text>Comment content unavailable.</Text>
              )}
            </Box>
          );
        })}
      </Stack>
    );
  };

  const renderRelatedState = () => {
    if (relatedState.status === 'loading') {
      return (
        <Inline space="space.100" alignBlock="center">
          <Spinner />
          <Text>Loading related issues...</Text>
        </Inline>
      );
    }

    if (relatedState.status === 'empty') {
      return <Text>No related issues found.</Text>;
    }

    if (relatedState.status === 'error') {
      return (
        <SectionMessage appearance="error" title="Could not load related issues">
          <Text>{relatedState.message}</Text>
        </SectionMessage>
      );
    }

    return (
      <Stack space="space.200">
        {relatedState.issues.map((relatedIssue) => (
          <Box key={relatedIssue.id}>
            <Inline space="space.100" shouldWrap>
              <Heading size="xsmall">
                {relatedIssue.url ? (
                  <Link href={relatedIssue.url} openNewTab>
                    {relatedIssue.key}
                  </Link>
                ) : (
                  relatedIssue.key
                )}
              </Heading>
              <Lozenge>{relatedIssue.relationship}</Lozenge>
            </Inline>
            <Text>{relatedIssue.summary}</Text>
            <Text>Status: {relatedIssue.status}</Text>
            {!relatedIssue.url && (
              <Text>Related issue link unavailable.</Text>
            )}
          </Box>
        ))}
      </Stack>
    );
  };

  const renderConfluenceState = () => {
    if (confluenceState.status === 'loading') {
      return (
        <Inline space="space.100" alignBlock="center">
          <Spinner />
          <Text>Searching Confluence...</Text>
        </Inline>
      );
    }

    if (confluenceState.status === 'empty') {
      return <Text>{confluenceState.message}</Text>;
    }

    if (confluenceState.status === 'error') {
      return (
        <SectionMessage appearance="error" title="Could not search Confluence">
          <Text>{confluenceState.message}</Text>
        </SectionMessage>
      );
    }

    return (
      <Stack space="space.200">
        {confluenceState.pages.map((page) => (
          <Box key={page.id}>
            <Heading size="xsmall">
              {page.url ? (
                <Link href={page.url} openNewTab>
                  {page.title}
                </Link>
              ) : (
                page.title
              )}
            </Heading>
            <Text>{page.preview}</Text>
            {!page.url && <Text>Confluence page link unavailable.</Text>}
            {page.contentError && (
              <Text>Page content is unavailable: {page.contentError}</Text>
            )}
          </Box>
        ))}
      </Stack>
    );
  };

  const renderInvestigationState = () => {
    if (issueState.status === 'loading') {
      return (
        <Inline space="space.100" alignBlock="center">
          <Spinner />
          <Text>Preparing incident investigation...</Text>
        </Inline>
      );
    }

    if (issueState.status === 'empty') {
      return <Text>Open a Jira issue to start an investigation.</Text>;
    }

    if (issueState.status === 'error') {
      return (
        <SectionMessage appearance="error" title="Investigation unavailable">
          <Text>Incident evidence could not be loaded from Jira.</Text>
        </SectionMessage>
      );
    }

    if (
      commentsState.status === 'loading' ||
      confluenceState.status === 'loading'
    ) {
      return (
        <Inline space="space.100" alignBlock="center">
          <Spinner />
          <Text>Combining Jira and Confluence evidence...</Text>
        </Inline>
      );
    }

    const investigation = buildIncidentInvestigation({
      issue: issueState.issue,
      comments:
        commentsState.status === 'success' ? commentsState.comments : [],
      linkedIssues:
        relatedState.status === 'success' ? relatedState.issues : [],
      confluencePages:
        confluenceState.status === 'success' ? confluenceState.pages : [],
      siteUrl: issueState.siteUrl,
    });
    const partialEvidence =
      commentsState.status === 'error' ||
      confluenceState.status === 'error' ||
      relatedState.status === 'error';

    return (
      <Stack space="space.200">
        {partialEvidence && (
          <SectionMessage appearance="info" title="Partial incident evidence">
            <Text>
              Some evidence could not be loaded. The investigation below uses
              only the evidence that was retrieved.
            </Text>
          </SectionMessage>
        )}

        <Box>
          <Heading size="small">Incident overview</Heading>
          <Stack space="space.100">
            <Text>{investigation.incident.summary || 'No issue summary available.'}</Text>
            <Text>
              Affected service: {investigation.incident.affectedService || 'Unknown'}
            </Text>
            <Text>
              Error codes: {investigation.incident.errorCodes.join(', ') || 'None returned'}
            </Text>
            <Text>
              Symptoms: {investigation.incident.symptoms.join(', ') || 'None returned'}
            </Text>
            <Text>
              Deployment clues:{' '}
              {investigation.incident.deploymentClues.join(', ') || 'None returned'}
            </Text>
          </Stack>
        </Box>

        <Box>
          <Heading size="small">Evidence-supported hypotheses</Heading>
          {investigation.hypotheses.length ? (
            <Stack space="space.200">
              {investigation.hypotheses.map((hypothesis) => (
                <Box key={hypothesis.title}>
                  <Inline space="space.100" shouldWrap>
                    <Heading size="xsmall">{hypothesis.title}</Heading>
                    <Lozenge>{hypothesis.confidence}</Lozenge>
                  </Inline>
                  <Text>{hypothesis.explanation}</Text>
                  <Text>Confidence rationale: {hypothesis.confidenceReason}</Text>
                  <Text>
                    Supporting source IDs:{' '}
                    {hypothesis.supportingEvidence.join(', ') || 'None'}
                  </Text>
                  <Text>
                    Missing evidence:{' '}
                    {hypothesis.contradictingOrMissingEvidence.join(' ') ||
                      'None returned'}
                  </Text>
                  <Text>
                    Confirm or reject by: {hypothesis.confirmationSteps.join(' ')}
                  </Text>
                </Box>
              ))}
            </Stack>
          ) : (
            <Text>
              No supported hypotheses were generated. The available evidence is
              insufficient.
            </Text>
          )}
        </Box>

        <Box>
          <Heading size="small">Investigation checklist</Heading>
          <Stack space="space.100">
            {investigation.checklist.map((step, index) => (
              <Text key={`${index}-${step}`}>
                {index + 1}. {step}
              </Text>
            ))}
          </Stack>
        </Box>

        <Box>
          <Heading size="small">Evidence and sources</Heading>
          {investigation.evidence.sources.length ? (
            <Stack space="space.100">
              {investigation.evidence.sources.map((source) => (
                <Box key={source.id}>
                  <Text>
                    {source.id}: {source.title}
                  </Text>
                  {source.url ? (
                    <Link href={source.url} openNewTab>
                      Open source
                    </Link>
                  ) : (
                    <Text>Source link unavailable.</Text>
                  )}
                  <Text>{source.excerpt}</Text>
                </Box>
              ))}
            </Stack>
          ) : (
            <Text>No source references were retrieved.</Text>
          )}
          <Text>
            Unknowns: {investigation.evidence.unknowns.join(' ')}
          </Text>
        </Box>
      </Stack>
    );
  };

  return (
    <Stack space="space.200">
      <Box>
        <Heading size="medium">OpsPilot</Heading>
        <Text>Live context from the Jira issue you are viewing</Text>
      </Box>
      {renderIssueState()}
      <Box>
        <Heading size="small">Comments</Heading>
        {renderCommentsState()}
      </Box>
      <Box>
        <Heading size="small">Related Issues</Heading>
        {renderRelatedState()}
      </Box>
      <Box>
        <Heading size="small">Confluence</Heading>
        {renderConfluenceState()}
      </Box>
      <Box>
        <Heading size="small">Incident Investigation</Heading>
        {renderInvestigationState()}
      </Box>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
