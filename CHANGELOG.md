# @adam-mcp/server

All notable changes to this project are documented here. Entries are written by
[Changesets](https://github.com/changesets/changesets) from the `.changeset/*.md`
files each pull request adds (see [docs/RELEASE.md](./docs/RELEASE.md)); the
project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## 1.1.2

### Patch Changes

- 39d6ffa: Update runtime dependencies: `@abaplint/core` 2.120.155, `@arc-mcp/xsuaa-auth` 1.2.4 (an MCP client may come back to its registered loopback address on another port; principal propagation no longer makes an extra token request), `@modelcontextprotocol/sdk` 1.32.3, `fast-xml-parser` 5.12.2 and `undici` 8.14.1. Security fixes in transitive packages: `node-forge`, `cross-spawn`, `hono`, `axios` and `semver`.

## 1.1.1

### Patch Changes

- c711e9e: A program that goes on after its last stop without ending, such as a report that shows its list, is no longer reported as "could not be released". With `trigger: "none"` the capture answers after ten seconds instead of a minute, with `release.unanswered: true`, and a program SAP gave no answer about is never aborted.

## 1.1.0

### Minor Changes

- 463f641: Over HTTP with XSUAA, `ABAP_DEBUGGER_REDIRECT_URI_PATTERNS` limits the return addresses MCP clients may sign in from, and `ABAP_DEBUGGER_DCR_TTL_SECONDS` makes their registrations expire. Both are optional: unset, sign-in works as before, and the server logs a warning that any HTTPS address can register.
- ab59b49: SAP_BASIS 7.50 and older with principal propagation: where SAP has no `systeminformation` resource and no `SAP_USER` is set, the debugger takes the session's logon user from the reentrance ticket SAP issues to that session, instead of refusing every capture. The ticket is read in memory and dropped, never logged or returned.
- 519340a: Over HTTP with XSUAA, a client that uses the XSUAA client ID directly may no longer return to any application under `*.hana.ondemand.com`, a domain every SAP BAIP account can host on. If your client runs there, list its exact address in `ABAP_DEBUGGER_REDIRECT_URI_PATTERNS`, along with those of your other clients. Clients that register themselves are not concerned.

### Patch Changes

- d59ea30: SAP product names: SAP BTP is now SAP BAIP (SAP Business AI Platform), SAP S/4HANA Cloud Public and Private Edition are SAP Cloud ERP Public and SAP Cloud ERP Private, SAP S/4HANA on-premise is SAP ERP, in the tool descriptions, messages and documentation.

## 1.0.1

### Patch Changes

- fc7d6f7: Update runtime dependencies (production closure): `@abaplint/core` 2.120.112, `@arc-mcp/xsuaa-auth` 1.2.2,
  `fast-xml-parser` 5.12.1, `undici` 8.13.1, and transitive SAP Cloud SDK 4.10, `@sap/xssec` 4.16, `axios`,
  `node-forge`, `follow-redirects`, and `hono` 4.13.21 / `@hono/node-server` 2.1.11 under the MCP SDK
  (minor/patch bumps; `npm audit` reports no vulnerability left in the runtime dependencies).

## 1.0.0

### Major Changes

- 74c3be0: First stable release, 1.0.0. Published to npm as `@adam-mcp/server` through Trusted Publishing (OIDC) only,
  with provenance; the bootstrap token is gone. No change to the tools, the configuration or the SAP BAIP
  deployment since 0.1.1.

## 0.1.1

### Patch Changes

- 20121ab: Publish on npm as `@adam-mcp/server`, in the `adam-mcp` organization (as ROSA's `@rosa-mcp/server`),
  instead of the unscoped `abap-debugger-mcp`. The command (`abap-debugger-mcp`), the server name in the
  MCP handshake and `/health`, and the SAP BAIP application are unchanged.

## 0.1.0

First version released by the release train: one-shot captures and interactive
debugging sessions of ABAP code over MCP (stdio or HTTP on SAP BAIP Cloud Foundry),
plus source reading and object search. Earlier `v0.0.x` tags were development
snapshots.
