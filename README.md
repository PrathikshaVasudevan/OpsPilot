# OpsPilot

**AI-assisted incident investigation inside Jira and Rovo**

OpsPilot is an Atlassian Forge application that helps engineering teams investigate Jira incidents with structured, evidence-backed context. It reads Jira issue fields, comments, linked issues and relevant Confluence runbooks, then presents confirmed facts, root-cause hypotheses, confidence levels, missing evidence and a recommended investigation checklist.

OpsPilot is read-only: it does not modify Jira issues, add comments, create tasks or execute remediation.

## Problem statement

Incident investigation often means manually correlating issue descriptions, comments, recent deployments, service errors, linked work and operational runbooks. Engineers can spend significant time gathering context before they can start meaningful diagnosis.

The more serious risk is overconfidence: a generic AI response may present an unverified explanation as a known root cause. OpsPilot is designed around a narrower, safer investigation workflow:

1. Retrieve available evidence from Atlassian products.
2. Separate confirmed facts from hypotheses.
3. Cite Jira and Confluence sources.
4. State missing evidence explicitly.
5. Recommend checks that a human engineer can perform.

## What OpsPilot does

OpsPilot provides two Jira experiences:

- A **Jira issue panel** that automatically reads the issue currently being viewed and builds an investigation summary.
- A **Rovo Agent** that uses a read-only Forge action to retrieve incident context and answer investigation questions.

The implementation supports HTTP 500/5xx deployment hypotheses and HTTP 401 authentication/configuration hypotheses. If evidence is insufficient, it returns no unsupported hypothesis and instead describes unknowns and a general investigation checklist.

## Key features

| Feature | Implemented behavior |
|---|---|
| Jira issue context | Reads summary, description, status, priority, assignee, reporter and issue links. |
| Recent comments | Retrieves up to 10 comments and renders them in the issue panel. |
| Linked issue context | Retrieves up to 5 linked issues, preserves relationship direction and displays a verified Jira link. |
| Confluence runbooks | Searches incident-specific terms, retrieves page bodies in ADF format and ranks relevant runbooks. |
| Evidence-backed hypotheses | Generates limited hypotheses only when the incident text contains supporting HTTP, deployment or authentication clues. |
| Confidence and uncertainty | Uses low or medium confidence, explains the confidence rationale and lists missing evidence. |
| Investigation checklist | Produces an ordered, incident-specific checklist for confirming or rejecting a hypothesis. |
| Source references | Provides source IDs for Jira issues, comments and accepted Confluence pages. |
| Rovo integration | Includes the `OpsPilot Incident Assistant` agent and `get-incident-context` action. |
| Safe failure handling | Preserves successfully retrieved evidence and reports partial Jira, Confluence or optional Graph failures. |

### Jira issue panel

The issue panel shows:

- Issue summary, status, priority and people
- Jira description and up to 10 recent comments
- Related issues and relationship types
- Accepted Confluence runbooks
- A structured incident overview
- Hypotheses, confidence rationale, missing evidence and confirmation steps
- Source IDs and source links

It includes loading, empty, partial-evidence and error states.

### Atlassian Rovo Agent

The manifest declares **OpsPilot Incident Assistant** with conversation starters for incident investigation. The agent prompt requires:

- A concise incident understanding
- Evidence-supported hypotheses
- Missing evidence and confidence explanations
- A tailored investigation checklist
- Source references
- Explicit disclosure when context is unavailable or partial

The agent must not invent evidence or claim that a hypothesis is confirmed.

### Read-only `get-incident-context` action

The Rovo action accepts an optional Jira issue key, but prefers trusted Forge context and normalizes issue keys before use. It returns:

- Incident summary and extracted clues
- Recent comments and linked issues
- Relevant Confluence pages
- Confirmed facts and unknowns
- Hypotheses and investigation checklist
- Source references
- Partial-failure details
- Optional Teamwork Graph status

The action does not accept model-supplied account data for authorization and uses the current Forge user context for Atlassian API calls.

### Confluence runbook retrieval

OpsPilot derives search signals from the Jira summary and description. It creates bounded CQL searches, retrieves candidate page bodies and applies a relevance ranking based on incident-domain terms, HTTP/error codes, technical runbook evidence and substantive troubleshooting steps.

Generic API or operational language alone is not sufficient. The ranking also rejects unrelated HR, payroll and stock content.

## How it works

```mermaid
flowchart LR
    U[Developer] --> JP[Jira issue panel]
    U --> RV[Rovo Agent]

    JP --> FH[Forge functions and resolvers]
    RV --> AC[get-incident-context action]
    AC --> FH

    FH --> JS[Jira REST API]
    FH --> CS[Confluence REST API]
    FH --> TG[Optional Teamwork Graph API]

    JS --> CT[Incident context collection]
    CS --> RR[Runbook ranking and retrieval]
    TG --> GF[Graph availability and relevance filter]

    CT --> IB[Incident investigation builder]
    RR --> IB
    GF --> IB

    IB --> UI[Structured Jira panel output]
    IB --> RO[Rovo response with source IDs]

    UI --> H[Human review]
    RO --> H
```

### Investigation workflow

1. **Open incident context** - A developer opens a Jira issue or asks the Rovo Agent to investigate it.
2. **Retrieve Jira evidence** - OpsPilot reads issue fields, up to 10 comments and related issue links.
3. **Retrieve linked issues** - Linked issue relationships are displayed as context, not automatically promoted to hypothesis evidence.
4. **Search Confluence** - Incident terms drive strict and broader CQL searches.
5. **Retrieve and rank runbooks** - Page bodies are fetched and evaluated before accepted results are returned.
6. **Build structured analysis** - The local investigation builder extracts service, HTTP codes, symptoms and deployment or authentication clues.
7. **Generate hypotheses** - Only supported patterns generate hypotheses. Confidence and missing evidence are explicit.
8. **Preserve uncertainty** - Failed or unavailable evidence is reported as a partial failure where possible.
9. **Leave action to humans** - Engineers review evidence and perform checks themselves.

No external LLM service is called by the repository implementation. Rovo supplies the conversational layer for the Agent, while evidence extraction and structured hypothesis generation are implemented locally in the Forge app.

## AI investigation methodology

The implementation follows an evidence-first method:

- **Confirmed facts** come from the issue summary and explicit text such as HTTP status codes.
- **Hypotheses** are limited patterns rather than unconstrained model guesses.
- **Supporting evidence** uses source IDs for the Jira issue, comments and accepted Confluence pages.
- **Confidence** is `low` or `medium` based on the amount and quality of available source evidence.
- **Missing evidence** is named explicitly, for example deployment diffs, logs, metrics or token-validation details.
- **Confirmation steps** tell engineers how to check or reject a hypothesis.
- **Linked issues** are listed separately and are not used as supporting evidence.
- **Unknowns** remain visible instead of being filled with assumptions.

The Jira issue panel and Rovo action are intended to guide investigation; they do not prove a root cause.

## Technology stack

| Layer | Technology | Rationale |
|---|---|---|
| Application platform | Atlassian Forge | Runs inside the Atlassian cloud and provides product API authorization and trusted product context. |
| Runtime | Node.js 24.x, ARM64 | Defined by the current Forge manifest. |
| Frontend | React 18 with `@forge/react` UI Kit | Uses native Forge UI components and Jira view context. |
| Backend | Forge resolvers and functions | Connects Jira views and Rovo actions to Atlassian APIs. |
| Jira | Jira REST API v3 | Retrieves issue fields, comments and issue links. |
| Documentation | Confluence REST API v1/v2 paths | Searches pages and retrieves Atlas Document Format bodies. |
| Rovo | Rovo Agent and Forge action | Provides a conversational interface with an explicit read-only evidence action. |
| Testing | Node.js built-in test runner | Keeps tests dependency-light and focused on deterministic investigation behavior. |

The repository does not include TypeScript or a separate frontend build toolchain.

## Atlassian integration details

### Jira issue panel

Manifest module: `jira:issuePanel`

- Key: `jira-issue-panel`
- Forge resource: `main-ui-kit/entry-2`
- Resolver: `jira-issue-panel.js`
- Frontend: `src/frontend/main-ui-kit/jira-issue-panel.jsx`

The panel uses trusted Jira view context to determine the current issue key.

### Rovo Agent

Manifest module: `rovo:agent`

- Name: `OpsPilot Incident Assistant`
- Key: `opspilot-incident-assistant`
- Action: `get-incident-context`

The prompt is explicit that evidence must not be invented and that hypotheses must remain unconfirmed.

### Read-only action

Manifest module: `action`

- Name: `Get incident context`
- Key: `get-incident-context`
- Optional input: `issueKey`
- Handler: `incident-context-action`

The action prefers trusted Forge Jira context over user-provided issue input.

### Confluence

Confluence integration is implemented as optional application compatibility. The manifest requests:

- `search:confluence`
- `read:page:confluence`

OpsPilot retrieves and ranks runbooks but does not modify Confluence content.

### Teamwork Graph scope

The manifest includes `read:graph:issue:jira`, and the action contains an optional Graph retrieval boundary using `api.asUser().requestTeamworkGraph(...)`.

This is a fallback integration with a 4-second timeout and bounded result list. It does **not** currently establish that Teamwork Graph is working on an evaluation or production site. If Graph data is unavailable or unsupported, the action reports that status and continues with Jira and Confluence evidence.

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
    ├── .gitignore
    ├── src/
    │   ├── jira-global-page.js
    │   ├── jira-issue-panel.js
    │   ├── resolvers/
    │   │   ├── jira-global-page.js
    │   │   ├── jira-issue-panel.js
    │   │   └── rovo-action.js
    │   └── frontend/main-ui-kit/
    │       ├── jira-global-page.jsx
    │       ├── jira-issue-panel.jsx
    │       ├── incident-investigation.js
    │       ├── confluence-context.js
    │       ├── confluence-relevance.js
    │       ├── confluence-ranking.js
    │       └── confluence-diagnostics.js
    └── tests/
        ├── incident-investigation.test.mjs
        ├── rovo-action.test.mjs
        ├── confluence-relevance.test.mjs
        └── confluence-ranking.test.mjs
```

The `jira-global-page` module is currently a minimal placeholder. The Jira issue panel is the primary implemented UI.

## Screenshots

The following placeholders are for genuine screenshots to be added after UI verification:

### Jira issue panel

![OpsPilot Jira issue panel - screenshot to be added](./docs/screenshots/opspilot-jira-issue-panel.png)

### Incident investigation output

![OpsPilot incident hypotheses and checklist - screenshot to be added](./docs/screenshots/opspilot-investigation-output.png)

### Rovo Agent conversation

![OpsPilot Rovo Agent - screenshot to be added](./docs/screenshots/opspilot-rovo-agent.png)

### Confluence runbook retrieval

![OpsPilot Confluence evidence - screenshot to be added](./docs/screenshots/opspilot-confluence-evidence.png)

## Prerequisites

- Windows, macOS or Linux
- Node.js 24.x
- npm
- Atlassian Forge CLI
- An Atlassian developer account
- A development Jira site
- Permission to install development apps
- A Confluence application connection if runbook retrieval is needed

No API keys or application secrets need to be added to the repository.

## Installation and setup

The following commands use the repository's actual `forge-app` directory.

Install the Forge CLI:

```powershell
npm install -g @forge/cli@16.1.0
```

Authenticate to Atlassian:

```powershell
forge login
```

Install dependencies:

```powershell
cd D:\Codegeist\OpsPilot\forge-app
npm install
```

Review and validate the Forge configuration:

```powershell
cd D:\Codegeist\OpsPilot\forge-app
forge lint
npm test
```

Deploy to the development environment:

```powershell
forge deploy --non-interactive -e development
```

If a scope or permission change requires a major-version approval, add the approval flag only when prompted by the deployment process:

```powershell
forge deploy --non-interactive -e development --approve MAJOR_VERSION_RULE
```

Install or upgrade the app on a Jira development site:

```powershell
forge install --non-interactive --upgrade --site <site-url> --product Jira --environment development --confirm-scopes
```

For a fresh Jira installation, omit `--upgrade`.

To add Confluence:

```powershell
forge install --non-interactive --site <site-url> --product Confluence --environment development --confirm-scopes
```

Replace `<site-url>` with the actual development site URL. These commands do not create or claim a public installation link.

## Development and deployment

Run tests:

```powershell
cd D:\Codegeist\OpsPilot\forge-app
npm test
```

Run Forge lint:

```powershell
cd D:\Codegeist\OpsPilot\forge-app
npx --yes @forge/cli@16.1.0 lint
```

Deploy after code or manifest changes:

```powershell
cd D:\Codegeist\OpsPilot\forge-app
forge deploy --non-interactive -e development
```

Reinstall or upgrade when Jira or Confluence scopes or permissions change.

View recent development logs:

```powershell
cd D:\Codegeist\OpsPilot\forge-app
forge logs --non-interactive -e development --since 15m --limit 100
```

There is no separate build script. Forge packages and validates the app during deployment.

## Testing

The repository's Node.js test suite is focused on deterministic evidence extraction, hypothesis generation, Rovo action behavior and Confluence relevance ranking.

Run:

```powershell
cd D:\Codegeist\OpsPilot\forge-app
npm test
```

### Verified repository scenarios

| Scenario | Repository verification |
|---|---|
| `PLAT-33510` - Payment API HTTP 500 | Payment issue fixture produces a deployment hypothesis, medium confidence when supporting comment and runbook evidence are present, and missing deployment-diff/log/metric evidence. |
| `PLAT-33511` - Authentication API HTTP 401 | Authentication fixture produces a configuration/token-validation hypothesis and a checklist for signature, issuer, audience, expiry, claims and identity-provider checks. |
| `PLAT-33255` - unrelated issue | The linked-issue tests preserve `PLAT-33255` as relationship context and verify it is not used as hypothesis evidence. The Confluence tests verify unrelated HR, payroll and stock content is rejected. |

The suite should also verify that:

- Insufficient evidence produces no unsupported hypothesis.
- Invalid issue keys are rejected.
- Linked issues remain separate from supporting evidence.
- Jira and comment links use the trusted site origin.
- Confluence failures are reported as partial failures.
- Teamwork Graph failures return an unavailable status instead of fabricated context.

### Latest verified test result

On 2026-12-22, the repository test suite passed:

- `28` tests passed
- `0` tests failed
- Forge CLI lint reported no issues

These results verify the checked-out repository. They do not claim a public production deployment or live Teamwork Graph availability.

## Limitations and current scope

- OpsPilot does not store investigation history.
- OpsPilot does not add Jira comments or create follow-up issues.
- OpsPilot does not execute remediation or change infrastructure.
- OpsPilot does not call an external LLM directly.
- The global Jira page module is only a placeholder.
- Teamwork Graph support is an optional boundary and is not verified as live on the current site.
- Live Rovo behavior depends on redeployment and installation on a configured development site.
- Hypotheses are intentionally limited to implemented HTTP 500/5xx deployment patterns and HTTP 401 authentication/configuration patterns.
- Related historical issue discovery is limited to Jira issue links currently present on the incident.

## Future improvements

- Live Teamwork Graph retrieval when the API is available
- Additional incident patterns for latency, database, queue and dependency failures
- Human-approved Jira actions such as comments and follow-up tasks
- Investigation history and result reuse
- Broader evidence extraction for logs and observability systems
- Improved Rovo response formatting and source presentation
- Screenshots and a public demo video
- Production deployment and public installation documentation

## Project information

- **Project:** OpsPilot
- **Hackathon:** Atlassian Codegeist 2026
- **Platform:** Atlassian Forge
- **Repository:** `PrathikshaVasudevan/OpsPilot`

## Acknowledgements

Built with Atlassian Forge, UI Kit, Jira, Confluence and Rovo APIs. This project uses Atlassian platform capabilities; it is not affiliated with or endorsed by Atlassian.
