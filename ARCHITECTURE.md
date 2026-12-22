# OpsPilot — Architecture

## Components

```mermaid
flowchart LR
    JP[Jira issue panel] --> R[Jira and Rovo resolvers]
    RV[Rovo Incident Assistant] --> A[get-incident-context action]
    A --> R
    R --> J[Jira REST API]
    R --> C[Confluence REST API]
    R --> G[Optional Teamwork Graph]
    J --> B[Incident investigation builder]
    C --> S[Confluence relevance and ranking]
    S --> B
    G --> B
    B --> P[Jira panel output]
    B --> O[Rovo structured response]
```

## Runtime data flow

1. The issue panel gets the current issue key with `view.getContext()`.
2. The frontend requests issue fields and comments from Jira.
3. Linked issue relationships are fetched and displayed separately.
4. The frontend derives Confluence search signals and ranks matching runbooks.
5. The Rovo action repeats evidence collection as a Forge resolver using `api.asUser()`.
6. The investigation builder extracts error codes, symptoms, service names and limited deployment or authentication clues.
7. A structured response is sent to the Jira UI or Rovo.

## Forge modules

| Module | Implementation |
|---|---|
| `jira:globalPage` | Placeholder global page. |
| `jira:issuePanel` | Implemented incident evidence and investigation UI. |
| `rovo:agent` | OpsPilot Incident Assistant prompt and conversation starters. |
| `action` | Read-only `get-incident-context` action. |

## Security and authorization

- Atlassian API calls use the Forge user context.
- The Rovo action prefers trusted Forge Jira context.
- The action validates issue keys against an allow pattern.
- Jira and Confluence source URLs are limited to trusted site origins.
- The app requests read-only Jira and Confluence scopes.
- It does not request write scopes or modify Jira or Confluence content.

## Availability handling

Jira issue retrieval is required for a successful action response. Comments, linked issues and Confluence evidence are collected independently so one failure can produce a partial success. Teamwork Graph is optional and has a 4-second timeout.