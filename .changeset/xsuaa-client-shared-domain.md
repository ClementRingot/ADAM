---
"@adam-mcp/server": minor
---

Over HTTP with XSUAA, a client that uses the XSUAA client ID directly may no longer return to any application under `*.hana.ondemand.com`, a domain every SAP BAIP account can host on. If your client runs there, list its exact address in `ABAP_DEBUGGER_REDIRECT_URI_PATTERNS`, along with those of your other clients. Clients that register themselves are not concerned.
