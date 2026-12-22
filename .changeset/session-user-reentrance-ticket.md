---
"@adam-mcp/server": minor
---

SAP_BASIS 7.50 and older with principal propagation: where SAP has no `systeminformation` resource and no `SAP_USER` is set, the debugger takes the session's logon user from the reentrance ticket SAP issues to that session, instead of refusing every capture. The ticket is read in memory and dropped, never logged or returned.
