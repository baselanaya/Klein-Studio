# Security

## Reporting a vulnerability

Report it privately on GitHub: the repository's **Security** tab, then **Report a vulnerability**. Do not open a
public issue for it. Say what an attacker can do, on which version, and how to reproduce it.

You get an answer within 7 days. A fix for a confirmed finding is released as soon as it is ready, and the advisory
names you if you want it to.

## Scope

Klein Studio runs on your own machine: a daemon on 127.0.0.1, the editor in your browser, and agents through MCP.
Findings that matter most are those that let another local user, a web page or an agent's input do more than it
should: read or edit documents it was not given, run code, or reach the network. Every limit an agent, a browser
tab and a network client is held to is in [docs/security/README.md](docs/security/README.md).

## Supported versions

The latest release on npm (`klein-studio`) gets security fixes.
