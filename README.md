# AEM MCP Server (aem-mcp-server)

[![Version](https://img.shields.io/npm/v/aem-mcp-server.svg)](https://npmjs.org/package/aem-mcp-server)
[![Release Status](https://github.com/easingthemes/aem-mcp-server/actions/workflows/release.yml/badge.svg)](https://github.com/easingthemes/aem-mcp-server/actions/workflows/release.yml)
[![CodeQL Analysis](https://github.com/easingthemes/aem-mcp-server/actions/workflows/codeql-analysis.yml/badge.svg?branch=main)](https://github.com/easingthemes/aem-mcp-server/actions/workflows/codeql-analysis.yml)
[![semver: semantic-release](https://img.shields.io/badge/semver-semantic--release-blue.svg)](https://github.com/semantic-release/semantic-release)
[![AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)



AEM MCP Server is a full-featured Model Context Protocol (MCP) server for Adobe Experience Manager (AEM). 
It provides a simple integration with any AI Agent.
This project is designed for non-technical persons who want to manage AEM via natural language.

---

## Overview

- **Manage your AEM instance with natural language** — content, components, assets, workflows
- **Works with any MCP-compatible client:**
  - **AI IDEs** — Cursor, VS Code + Copilot, Windsurf, Cline, JetBrains AI Assistant, Zed
  - **CLI agents** — Claude Code, GitHub Copilot CLI, Gemini CLI, Amazon Q CLI
  - **Chat & desktop apps** — Claude Desktop, ChatGPT Desktop, Goose
- **Supports both AEMaaCS and self-hosted AEM instances**
- **Two transport modes** — stdio via `npx` (recommended, zero install) and streamable HTTP

---

## Quick Start

### Prerequisites
- Node.js 20.19.0+ || 22.12.0+ || 23+
- Access to an AEM instance (local or remote)

### Stdio Transport (recommended)

No installation needed — the AI agent downloads and spawns the process automatically via `npx`.

Add to your project's MCP config (`.mcp.json`, `.vscode/mcp.json`, `.cursor/mcp.json`, etc.):

```json
{
  "mcpServers": {
    "AEM": {
      "command": "npx",
      "args": ["-y", "aem-mcp-server", "-t", "stdio", "-H", "http://localhost:4502", "-u", "admin", "-p", "admin"]
    }
  }
}
```

> **Secrets:** Don't put passwords in `args`. Command line arguments are visible to every local user (`ps`), also when the client expands them from a variable such as `${AEM_PASSWORD}`. Pass instances with a password in the `AEM_INSTANCES` environment variable instead (format: see [Multi-instance](#multi-instance)).
>
> MCP config files are typically committed to the repo, so reference the value with your client's env var syntax:
>
> | Client | Syntax |
> |---|---|
> | Claude Code (`.mcp.json`) | `${AEM_INSTANCES}` |
> | VS Code / Copilot | `${input:aem-instances}` (prompts securely) or `envFile` |
> | Cursor | `${env:AEM_INSTANCES}` |
>
> Example (Claude Code), with `AEM_INSTANCES="local:http://localhost:4502:admin:<password>"` set in your environment:
> ```json
> {
>   "mcpServers": {
>     "AEM": {
>       "command": "npx",
>       "args": ["-y", "aem-mcp-server", "-t", "stdio"],
>       "env": { "AEM_INSTANCES": "${AEM_INSTANCES}" }
>     }
>   }
> }
> ```

### Streamable HTTP Transport (alternative)

For scenarios where you need a persistent server (shared team server, multiple clients connecting simultaneously, etc.), install globally and start the server manually:

```sh
npm install aem-mcp-server -g
aem-mcp -H=http://localhost:4502 -u=admin -p=admin
```

Then point your AI agent to the URL:

```json
{
  "mcpServers": {
    "AEM": {
      "url": "http://127.0.0.1:8502/mcp"
    }
  }
}
```

[![Install MCP Server](https://cursor.com/deeplink/mcp-install-dark.svg)](https://cursor.com/en/install-mcp?name=AEM&config=eyJ1cmwiOiJodHRwOi8vMTI3LjAuMC4xOjg1MDIvbWNwIn0%3D)

### Configuration

```
Options:
  -H, --host                         [string] [default: "http://localhost:4502"]
  -u, --user                                         [string] [default: "admin"]
  -p, --pass                                         [string] [default: "admin"]
  -i, --id              clientId                          [string] [default: ""]
  -s, --secret          clientSecret                      [string] [default: ""]
  -a, --auth            Auth mode, or set AEM_AUTH. auto: per instance: basic
                        with user/pass (or OAuth S2S with id/secret); an
                        --instances entry without user:pass uses admin/admin on
                        localhost and browser SSO on any other host. browser:
                        browser SSO for every instance
                         [string] [choices: "auto", "browser"] [default: "auto"]
      --login           Sign in to --host in a browser window, save the session,
                        then exit                     [boolean] [default: false]
      --logout          Delete the saved browser session for --host, then exit
                                                      [boolean] [default: false]
      --session-cookie  Print the Cookie header value of the saved browser
                        session for --host (for scripts), then exit. Exit code 1
                        if there is no valid session  [boolean] [default: false]
  -m, --mcpPort                                         [number] [default: 8502]
      --mcpHost         Address to listen on. Default: 127.0.0.1, or all
                        interfaces when MCP_USERNAME and MCP_PASSWORD are set
                                                                        [string]
  -t, --transport       Transport mode: http (default) or stdio
                           [string] [choices: "http", "stdio"] [default: "http"]
  -I, --instances       Named AEM instances, "name:host[:port][:user:pass]"
                        comma-separated, e.g. "local:http://localhost:4502:admin
                        :admin,qa:https://qa.example.com". Command line
                        arguments are visible to other local users: to pass
                        passwords, set the AEM_INSTANCES environment variable
                        (same format) instead. --instances wins over
                        AEM_INSTANCES                     [string] [default: ""]
      --version         Show version number                            [boolean]
  -h, --help            Show help                                      [boolean]
```

**Who can reach the MCP endpoint (HTTP transport):**
- The HTTP server acts on AEM with the credentials you start it with, so treat `/mcp` like those credentials.
- **Default (no `MCP_USERNAME`/`MCP_PASSWORD`):** the server listens on `127.0.0.1` only and answers only requests whose `Host` is `localhost`, `127.x.x.x` or `[::1]`. Requests with an `Origin` from another website are refused with `403`.
- **Remote use requires credentials:** set `MCP_USERNAME` and `MCP_PASSWORD` to enable HTTP Basic auth on every request (including from localhost). The server then listens on all interfaces. There are no default credentials.
- `--mcpHost` overrides the listen address. `--mcpHost 0.0.0.0` without credentials still refuses requests with a non-local `Host` header, so it does not make the server usable from other machines.
- Wildcard CORS (`Access-Control-Allow-Origin: *`) was removed: only pages served from `localhost`/loopback (for example a local MCP inspector) may read responses.
- The stdio transport is not affected by these settings.

**Authentication:**
- For **AEMaaCS**, use `clientId` and `clientSecret` for OAuth S2S authentication. [More info](https://developer.adobe.com/developer-console/docs/guides/authentication/ServerToServerAuthentication/implementation).
- For **self-hosted AEM**, use `user`/`pass`. Default credentials are `admin:admin`.
- For **per-user SSO** (AEM Managed Services, on-prem with SAML or IMS login, AEMaaCS), use `--auth browser`, or leave out user:pass for that entry in `--instances`. See below.

**Per-user SSO login (`--auth browser`):**

Each user signs in with their own SSO, the same as when they open AEM in the browser. The MCP server then works as that user, with that user's AEM permissions. No passwords or tokens go in the config.

```json
{
  "mcpServers": {
    "AEM": {
      "command": "npx",
      "args": ["-y", "aem-mcp-server", "-t", "stdio", "-H", "https://author-example.adobecqms.net", "--auth", "browser"]
    }
  }
}
```

- On the first request, a browser window opens on the AEM login page. The user signs in as usual and the window closes by itself.
- The session is saved in `~/.aem-mcp/sessions/` (readable only by the user) and reused, also after a restart. When AEM ends the session, the browser opens again. The browser profile is kept, so the identity provider often remembers the user and the login is one click.
- If the sign-in takes longer than 45 seconds, the first request returns a "please sign in, then retry" message. The browser window stays open, and the next request uses the new session.
- To sign in before using the MCP client: `npx aem-mcp-server -H https://author-example.adobecqms.net --login`. To sign out: `--logout`.
- Scripts can reuse the session: `npx aem-mcp-server -H https://author-example.adobecqms.net --session-cookie` prints the `Cookie` header value (exit code 1 when there is no valid session). For example: `curl -H "Cookie: $(npx aem-mcp-server -H "$HOST" --session-cookie)" "$HOST/content/site.json"`. Writes also need AEM's CSRF token from `/libs/granite/csrf/token.json`, sent as the `CSRF-Token` header.
- Needs Google Chrome or Microsoft Edge on the machine, or set `AEM_MCP_BROWSER` to the path of a Chromium-based browser. It uses the optional `playwright-core` package; no browser is downloaded.
- Works only where the MCP server runs on the user's own computer (stdio, or HTTP on localhost). A shared HTTP server can't open a browser for each user.
- Writes send AEM's CSRF token automatically.
- Environment variables: `AEM_MCP_HOME` (default `~/.aem-mcp`), `AEM_MCP_BROWSER`, `AEM_MCP_LOGIN_WAIT_MS` (default `45000`).

**Saved session file (supported format):**

Other tools may read the saved SSO session, for example to sign a Playwright browser in to the same AEM host. This format is stable: a change to it is a breaking change, and a test guards it.

- Path: `${AEM_MCP_HOME:-~/.aem-mcp}/sessions/<key>.json`, file mode `0600`.
- `<key>`: the first 16 hex characters of `sha256(host)`, where `host` is the AEM URL as given (`https://author.example.com`) with trailing `/` removed.
- Content (JSON):
  ```json
  {
    "host": "https://author.example.com",
    "cookies": [
      { "name": "login-token", "value": "...", "domain": "author.example.com", "path": "/", "expires": 1767225600 }
    ],
    "savedAt": 1767182400000
  }
  ```
  - `cookies`: the cookies the browser holds for the host after sign-in, including `login-token`. `expires` is in seconds since the epoch, `-1` for a session cookie (Playwright's cookie format).
  - `savedAt`: milliseconds since the epoch.
- The file holds a live AEM session: treat it like a password and never log or share it.

#### Multi-instance

Connect to one or more named AEM instances with the `AEM_INSTANCES` environment variable (recommended) or `-I`/`--instances`. Both use the same format:
```sh
export AEM_INSTANCES="author:http://localhost:4502:admin:admin,publish:http://localhost:4503:admin:admin"
aem-mcp
```
All tools will get an `instance` parameter to target a specific instance. The first entry is the default.

Entry format: `name:host[:port][:user:pass]`. The host may start with `http://` or `https://` (without one, `http://` is used). The password may contain `:` but not `,`.

| Setting | Order (first one set wins) |
|---|---|
| Instances | `-I`/`--instances`, `AEM_INSTANCES`, then `--host` with `--user`/`--pass` (default `http://localhost:4502`, `admin:admin`) |
| Auth mode | `-a`/`--auth`, `AEM_AUTH` (`auto` or `browser`), then `auto` |

- An environment value counts as not set when it is empty, only whitespace, or an unexpanded placeholder: `$(NAME)` or `${...}`.
- When `AEM_INSTANCES` is set, `--host`, `--user`, `--pass`, `--id` and `--secret` are ignored, the same as with `-I`.
- Use `-I` only for entries without a password. The server prints a warning when `-I` contains credentials.

Auth is chosen per entry. With the default `--auth auto`:

| Entry | Auth |
|---|---|
| has `user:pass` | basic auth with those credentials |
| no `user:pass`, host is `localhost` or a loopback address | basic auth `admin:admin` |
| no `user:pass`, any other host | browser SSO (`--auth browser` behavior for that entry) |

Default credentials are never sent to a remote host. With `--auth browser`, every entry uses browser SSO and any `user:pass` is ignored.

Local AEM with admin, QA over SSO:
```sh
AEM_INSTANCES="local:http://localhost:4502:admin:admin,qa:https://qa-author.example.com" aem-mcp -t stdio
```

---

## Features

- **57 MCP Tools** covering pages, components, assets, workflows, content fragments, and experience fragments
- **MCP Resources** — agents discover components, sites, templates, and workflow models upfront via `resources/list`, eliminating discovery roundtrips
- **Tool Annotations** — every tool tagged with `group`, `readOnly`, and `complexity` so agents can make smarter tool selection decisions
- **Response Verbosity** — `verbosity` parameter (`summary`/`standard`/`full`) on content-reading tools strips JCR internals and truncates long text
- **Actionable Errors** — error responses include `suggestion` and `alternatives` fields for self-healing agent workflows
- **Component Operations**: Update, scan, add, convert, and bulk-manage AEM components (including Experience Fragments)
- **Content & Experience Fragments**: Full CRUD + variation management for both CF and XF, plus server-side JSON-string field merging (`manageContentFragment` action `mergeJsonField`) for CFs that store a whole key→value map inside one JSON-encoded field
- **Advanced Search**: QueryBuilder, fulltext, fuzzy, and enhanced page search
- **Replication & Workflows**: Publish/unpublish content, start/advance/delegate workflow stages
- **Text & Image Extraction**: Extract all text and images from pages, including fragments
- **Template & Structure Discovery**: List templates, analyze page/component structure
- **Multi-instance**: Connect to multiple AEM instances simultaneously; tools and resources are instance-aware
- **Security**: Basic auth and OAuth S2S, environment-based config, safe operation defaults

---

## Usage

Once configured in your AI IDE, just ask in natural language:

```
List all components on MyPage
```

### Merging into a JSON-string field

Some Content Fragments store an entire key→value map inside a single field as a JSON-encoded
string. To upsert a few keys without round-tripping the whole blob, use the `mergeJsonField`
action — the read-merge-write happens server-side:

```jsonc
{
  "action": "mergeJsonField",
  "fragmentPath": "/content/dam/<site>/.../labels",
  "field": "CFMValue",                 // the field holding the JSON string
  "jsonPointer": "/0/content/0/value", // RFC-6901 pointer to the object to merge into ("" = field root)
  "merge": { "search": "Search", "clear_search": "Clear search" },
  "variation": "master"                // default: master
}
```

New keys are added, existing keys overwritten (deep-merge), and untouched keys preserved. The
response reports the keys added/overwritten and the before/after key count at the pointer.

## MCP Resources

The server exposes read-only MCP resources so agents can discover AEM catalogs without tool calls:

| Resource URI | Description |
|---|---|
| `aem://{instance}/components` | All components (name, resourceType, title, group) |
| `aem://{instance}/sites` | Site roots and language structure under /content |
| `aem://{instance}/templates` | Available page templates (path, title) |
| `aem://{instance}/workflow-models` | Workflow models (ID, title, description) |

Resources return summary data only. In multi-instance mode, each instance gets its own set of resource URIs.

## API Documentation

For detailed API documentation, please refer to the [API Docs](docs/API.md).

## Similar Projects

1. https://github.com/easingthemes/aem-mcp-server (Used as a base for this project)
1. https://github.com/indrasishbanerjee/aem-mcp-server (Used as a base for #1)
1. https://www.npmjs.com/package/@myea/aem-mcp-handler (Looks like an original source of #2)
