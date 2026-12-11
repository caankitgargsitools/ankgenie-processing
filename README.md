# ankgenie-processing

Bulk processing jobs for a private research study. This repository holds only the job runner: no data, no strategy, no
key and no result. Each job fetches what it needs at run time through a private, token-checked door (GitHub OIDC) and sends
its results back to a private store. Logs print only short status lines.
