# ankgenie-processing

A bulk processing job. This repository holds only the job runner: no data, no key and no result.

`news.yml` imports public news data (GDELT): `tools/news.mjs` fetches its program at run time through a private, token-checked
door (GitHub OIDC), runs it, and the program sends the public news data on. Only short count lines are logged.
