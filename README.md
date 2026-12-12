# OpsPilot

**Evidence-backed incident investigation for Jira, Confluence and Rovo**

OpsPilot is an Atlassian Forge application that helps engineering teams investigate Jira incidents without turning a generic chatbot into the source of truth. It retrieves Jira issue context, recent comments, linked issues and relevant Confluence runbooks, then presents evidence-backed hypotheses, uncertainty, investigation steps and source references through a Rovo Agent and a Jira issue panel.

## Project status

OpsPilot is implemented for Atlassian Codegeist 2026 as a working development application.

The verified development snapshot includes:

- Jira issue panel with incident overview, comments, related issues, Confluence evidence and investigation output
- Rovo Agent named **OpsPilot Incident Assistant**
- Read-only `get-incident-context` Rovo action
- Evidence-backed hypotheses with low/medium confidence and missing-evidence explanations
- Relevant Confluence runbook retrieval and rejection of unrelated pages
- Verified Jira, comment, linked-issue and Confluence source links
- Optional Teamwork Graph boundary with graceful fallback

The latest verified development deployment was **5.8.0**. The current verification run completed:

- `npm test`: 28 tests passed
- `npx --yes @forge/cli@16.1.0 lint`: no issues
- `git diff --check`: passed

## Problem statement

Incident investigation often requires engineers to manually connect Jira descriptions, comments, linked issues, deployment clues, runbooks and historical documentation. This is slow, easy to miss, and risky when a possible explanation is presented as a confirmed root cause.

OpsPilot focuses on a narrower, safer workflow:

1. Collect only the available incident evidence.
2. Separate confirmed facts from hypotheses and unknowns.
3. Cite the Jira or Confluence source behind each claim.
4. Recommend practical checks without claiming that a root cause has been proven.

## Target users

- Software engineers investigating Jira incidents
- On-call engineers looking for relevant runbooks and prior context
- Engineering teams that want a transparent, evidence-linked investigation workflow
- Hackathon reviewers evaluating a real Forge and Rovo integration

## Key features

### Jira issue panel

The Jira issue panel retrieves and displays:

- Issue summary, description, status, priority, assignee and reporter
- Up to 10 recent comments
- Linked Jira issues with relationship type
- Relevant Confluence pages
- Incident overview
- Evidence-supported hypotheses
- Confidence and missing-evidence explanations
- Ordered investigation checklist
- Source IDs and links

The panel uses separate loading, empty, partial-data and error states. Linked issues are displayed as relationships and are not automatically treated as evidence for a hypothesis.

### Rovo Agent

The manifest declares **OpsPilot Incident Assistant** with:

- A read-only incident investigation prompt
- Conversation starters for incident investigation
- The `get-incident-context` action
- Explicit instructions not to invent evidence or confirm an unverified root cause

The Rovo action accepts an optional Jira issue key, but prefers trusted Forge Jira context. It validates and normalizes issue keys and does not use model-supplied account values for authorization.

### Evidence-backed investigation

The investigation builder:

- Identifies the affected service/API, HTTP error codes and symptoms
- Extracts deployment/configuration clues
- Builds timeline clues from comments
- Generates approximately 2-4 hypotheses only when the incident text supports them
- Assigns low or medium confidence based on available evidence quality
- Identifies missing evidence
- Produces practical, incident-specific investigation steps
- Keeps Jira issue, comment, linked issue and Confluence source references separate

The current builder supports:

- HTTP 5xx plus deployment/release context
- HTTP 401 plus authentication/configuration context

It does not claim a root cause is confirmed.

### Confluence relevance

OpsPilot derives incident search signals from Jira summary and description, searches Confluence using bounded CQL queries, retrieves page bodies and applies the existing relevance-ranking logic.

The ranking logic rejects unrelated HR, payroll, stock and generic technical pages. It accepts relevant runbooks only when the page has sufficient incident-domain and operational evidence.

### Source links

Source links are generated from trusted site context:

- Jira issue links use the development/site browse URL
- Comment links add `focusedCommentId`
- Linked issue links use the issue key and trusted site origin
- Confluence links use the retrieved page URL

The application does not construct a browse link from an unverified identifier.

## Investigation workflow

1. A developer opens a Jira issue.
2. The Jira issue panel retrieves issue details and comments.
3. Linked issues are collected and displayed separately.
4. Confluence is searched using incident-specific terms.
5. Relevant pages are ranked and accepted only when the existing relevance rules are satisfied.
6. The incident builder creates a structured overview, hypotheses, missing evidence and checklist.
7. The Rovo Agent invokes `get-incident-context`.
8. The action returns structured Jira, Confluence and optional Teamwork Graph evidence.
9. Rovo presents the investigation with source IDs and explicit uncertainty.

If comments, linked issues or Confluence retrieval fail, the action preserves the successful data and reports partial failures.

## Architecture

```text
Jira issue panel                 Rovo Agent
        |                              |
        |                              |
        +---------- Forge app ---------+
                       |
       +---------------+---------------+
       |                               |
  Jira REST APIs                 Confluence APIs
       |                               |
       +---------------+---------------+
                       |
             Incident evidence builder
                       |
       Structured overview, hypotheses,
       checklist, evidence and source IDs
                       |
             Rovo natural-language output

Optional:
  Teamwork Graph curated query -> graceful unavailable fallback
```

The application is implemented with:

- Atlassian Forge
- Node.js 24.x runtime
- JavaScript/JSX
- `@forge/react` UI Kit components
- `@forge/bridge`
- `@forge/api`
- `@forge/resolver`
- Node.js built-in test runner

The repository does not use TypeScript, an external LLM service or a separate frontend build system.

## Atlassian integrations

### Jira

The app requests `read:jira-work` and uses Jira REST APIs to retrieve:

- Issue fields
- Recent comments
- Issue links
- Linked issue details

The Jira issue panel is the primary user interface.

### Confluence

The app requests:

- `search:confluence`
- `read:page:confluence`

It searches Confluence, retrieves page bodies in Atlas Document Format and applies the existing relevance-ranking module.

### Rovo

The manifest declares:

- `rovo:agent`
- `action`
- A Forge function handler

The Rovo action is read-only and returns compact structured evidence.

### Teamwork Graph

Teamwork Graph is implemented as an optional integration boundary.

The current code:

- Uses `api.asUser().requestTeamworkGraph(...)`
- Calls the curated `jiraWorkItemHierarchy` query
- Requests `read:graph:issue:jira`
- Uses a bounded result limit and timeout
- Filters graph items for relevance to the incident
- Returns source identifiers and links when available
- Falls back gracefully when the API is unavailable

The current evaluation environment does **not** support the required live Teamwork Graph operation. The live site returned:

> `An operation is not implemented: In evaluation not implemented yet`

The error path references `/graphStore/cypherQueryV2`. OpsPilot does not fabricate graph relationships or claim that live Teamwork Graph context was retrieved.

## Manifest and permissions

The current manifest uses:

- Jira as the required application
- Confluence as the optional application
- Node.js 24.x runtime
- ARM64 architecture
- Read-only Jira and Confluence scopes
- `read:graph:issue:jira` for the optional Teamwork Graph path

No Jira or Confluence write scopes are requested.

## Project structure

```text
OpsPilot/
├── README.md
├── ARCHITECTURE.md
├── FEATURES.md
├── ROADMAP.md
└── forge-app/
    ├── manifest.yml
    ├── package.json
    ├── package-lock.json
    ├── src/
    │   ├── frontend/
    │   │   └── main-ui-kit/
    │   │       ├── jira-issue-panel.jsx
    │   │       ├── jira-global-page.jsx
    │   │       ├── confluence-context.js
    │   │       ├── confluence-relevance.js
    │   │       ├── confluence-ranking.js
    │   │       ├── confluence-diagnostics.js
    │   │       └── incident-investigation.js
    │   └── resolvers/
    │       ├── jira-issue-panel.js
    │       ├── jira-global-page.js
    │       └── rovo-action.js
    └── tests/
        ├── confluence-ranking.test.mjs
        ├── confluence-relevance.test.mjs
        ├── incident-investigation.test.mjs
        └── rovo-action.test.mjs
```

The current Jira global-page module is a basic placeholder. The Jira issue panel is the primary implemented investigation experience.

## Prerequisites

- Node.js 24.x recommended
- npm
- Atlassian Forge CLI 16.1.0 or newer
- Atlassian developer account
- Atlassian development site with Jira
- Confluence connection for Confluence evidence
- Permission to install development apps on the site

Install the Forge CLI:

```powershell
npm install -g @forge/cli@16.1.0
```

Authenticate:

```powershell
forge login
```

## Install and run

From the repository root:

```powershell
cd forge-app
npm install
```

Validate the app:

```powershell
forge lint
npm test
```

Deploy to the development environment:

```powershell
forge deploy --non-interactive -e development
```

If a major-version approval is required:

```powershell
forge deploy --non-interactive -e development --approve MAJOR_VERSION_RULE
```

Install or upgrade Jira:

```powershell
forge install --non-interactive --upgrade --site <site-url> --product Jira --environment development --confirm-scopes
```

For a fresh Jira installation, omit `--upgrade`.

Connect Confluence as the optional product:

```powershell
forge install --non-interactive --site <site-url> --product Confluence --environment development --confirm-scopes
```

Do not use `--no-verify` for deployment.

## Development and test commands

Run all tests:

```powershell
cd forge-app
npm test
```

Run Forge lint:

```powershell
cd forge-app
npx --yes @forge/cli@16.1.0 lint
```

Run the repository patch check:

```powershell
git diff --check
```

View recent development logs:

```powershell
cd forge-app
forge logs --non-interactive -e development --since 15m --limit 100
```

The repository has no separate build script. Forge deploy packages and validates the app.

## Demo scenarios

### Payment incident: `PLAT-33510`

Expected live behavior:

- Identify the Payment API
- Identify HTTP 500 symptoms
- Retrieve `RB - Billing Health Monitoring`
- Present deployment regression as a hypothesis, not a confirmed root cause
- Identify missing deployment diff, logs, metrics and rollback evidence
- Display a practical investigation checklist
- Show correct Jira, comment, linked-issue and Confluence links
- Display `PLAT-33255` as a related issue, not causal evidence

This scenario was performed on the development site during live verification.

### Authentication incident: `PLAT-33511`

Expected live behavior:

- Identify the Authentication Service
- Identify HTTP 401 symptoms
- Retrieve `Authentication API HTTP 401 Troubleshooting Runbook`
- Present token-validation/configuration investigation paths
- Clearly identify missing configuration values, logs, signing-key checks and identity-provider evidence
- Display a practical investigation checklist
- Show correct source links

This scenario was performed on the development site during live verification.

### Unrelated issue: `PLAT-33255`

The unrelated Jira issue `PLAT-33255` was opened and invoked through OpsPilot.

Verified behavior:

- No matching Confluence pages were found.
- No unsupported root-cause hypotheses were generated.
- No affected service, error code or deployment clue was invented.
- Only the available Jira issue evidence was displayed.
- A general investigation checklist was provided.

This scenario was performed on the development site during live verification.

### Rovo Agent

On a Jira issue:

1. Open **Ask Rovo**.
2. Switch to **OpsPilot Incident Assistant**.
3. Start a new chat.
4. Enter `Investigate the current Jira incident`.
5. Verify that the action invokes `get-incident-context`.
6. Review the incident summary, hypotheses, missing evidence, checklist and source references.

## Current limitations

- Teamwork Graph live retrieval is unavailable on the current evaluation site.
- The Rovo Agent and action are verified in the development environment, not a production deployment.
- The current Jira global page is a placeholder.
- OpsPilot does not modify Jira or Confluence.
- OpsPilot does not store investigation history.
- OpsPilot does not use an external LLM service.
- The repository does not currently include screenshots or a demo video.

## Future improvements

- Enable live Teamwork Graph retrieval when the evaluation environment supports the required operation
- Add human-approved Jira follow-up actions
- Preserve investigation history
- Add more unrelated and insufficient-evidence test cases
- Improve Rovo response formatting and source-link presentation
- Add production deployment and installation documentation
- Add a public demo video and screenshots

## Contribution

Contributions should preserve the existing Forge architecture and the evidence-first investigation behavior.

Before opening a pull request:

1. Keep application changes inside `forge-app`.
2. Add focused tests for behavior changes.
3. Run `npm test`.
4. Run `npx --yes @forge/cli@16.1.0 lint`.
5. Run `git diff --check`.
6. Do not add secrets, tokens or personal account data.
7. Do not label mock or unavailable Teamwork Graph data as live.

## Verification disclosure

The current README documents only behavior implemented in the repository and verified in the development environment. The Teamwork Graph limitation is deliberately disclosed rather than represented as a successful live integration.
