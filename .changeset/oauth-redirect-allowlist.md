---
"@adam-mcp/server": minor
---

Over HTTP with XSUAA, `ABAP_DEBUGGER_REDIRECT_URI_PATTERNS` limits the return addresses MCP clients may sign in from, and `ABAP_DEBUGGER_DCR_TTL_SECONDS` makes their registrations expire. Both are optional: unset, sign-in works as before, and the server logs a warning that any HTTPS address can register.
