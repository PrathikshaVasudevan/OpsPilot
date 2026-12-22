# OpsPilot — Features

## Implemented

- Jira issue panel with issue details, comments and linked issues
- Rovo Agent and read-only `get-incident-context` action
- Evidence collection from Jira and Confluence
- Confluence page retrieval and relevance ranking
- Deployment-regression hypotheses for supported HTTP 5xx evidence
- Authentication or token-validation hypotheses for supported HTTP 401 evidence
- Low/medium confidence rationale and missing evidence
- Investigation checklist generation
- Verified source IDs and trusted Jira/Confluence links
- Partial-failure handling
- Optional, bounded Teamwork Graph retrieval with graceful fallback

OpsPilot does not modify Jira or Confluence content and does not execute remediation.

## Repository test coverage

The Node.js test suite covers:

- HTTP 500 deployment evidence
- HTTP 401 authentication and configuration evidence
- Insufficient evidence
- Linked issue separation
- Jira source-link safety
- Rovo issue-key validation
- Partial retrieval failures
- Confluence relevance
- Teamwork Graph unavailable and filtering behavior

Run `npm test` from `forge-app`.

## Future work

- Live Teamwork Graph reliability
- Human-approved Jira comments or follow-up tasks
- Investigation history
- More incident patterns
- Additional observability integrations