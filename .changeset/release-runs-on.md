---
"@adam-mcp/server": patch
---

A program that goes on after its last stop without ending, such as a report that shows its list, is no longer reported as "could not be released". With `trigger: "none"` the capture answers after ten seconds instead of a minute, with `release.unanswered: true`, and a program SAP gave no answer about is never aborted.
