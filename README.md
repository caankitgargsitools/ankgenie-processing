# ankgenie-processing

Bulk processing jobs for a private research study. This repository holds only the job runner: no data, no strategy, no
key and no result. Each job fetches what it needs at run time through a private, token-checked door (GitHub OIDC) and sends
its results back to a private store. Logs print only short status lines.

`news.yml` runs the desk's news import the same way: `tools/news.mjs` fetches the private news program through the same door
(its own token profile), runs it, and the program sends public news data (GDELT) to the desk. Only short count lines are logged.

`theta.yml` (by hand only) runs a private options history test the same way: `tools/theta.mjs` fetches the private program, its
price files and a public volatility index through the door (its own token profile), runs it and uploads the results privately.
