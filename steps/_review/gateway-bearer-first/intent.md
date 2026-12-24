# Intent: The gateway refuses a request before it reads its body

Author: Architect OS maintainers
Status: ready

## Problem

The HTTP host of the gateway is `gateway/src/presentation/http-host.ts::createHttpHost`. For every POST to /mcp, its helper `gateway/src/presentation/http-host.ts::readJson` reads the whole body into memory and parses it, and only then hands it to the HTTP transport of the MCP SDK. The bearer of the header Authorization is copied to the request, and nobody checks it at that point. It is checked later, and only for a tool call: the use case `gateway/src/application/call-tool.ts::CallTool` asks the port `gateway/src/domain/ports.ts::Authenticator`.

Three faults follow. A caller without a token can make the process hold as many bytes as it sends. The MCP methods that open a session and list the tools, served by `gateway/src/presentation/mcp-server.ts::createGatewayServer`, answer a caller without a token, so anybody who reaches the port can read the catalogue of the tools. A body that is not JSON makes the helper throw, and the caller gets 500 although the fault is its own.

The roadmap records this as the brick "The gateway refuses before it reads", still to be built: its row in `docs/technical-reference.md` and its file `docs/diagrams/architecture/bricks/gateway-refuses-first.json`.

## Proposed outcome

1. A POST to /mcp whose bearer is missing or not valid is answered 401 with the headers "WWW-Authenticate: Bearer" and "Connection: close". The gateway reads no byte of its body, and the connection is closed: without the second header, Node keeps the connection open and goes on draining a body that never ends. This holds for every MCP method.
2. The refusal is written once to the port `gateway/src/domain/ports.ts::AuditLog`: outcome error, error code UNAUTHORIZED, subject anonymous, owner null, and an empty string as the tool, since the body that names it was not read. The type `gateway/src/domain/ports.ts::AuditEntry` does not change.
3. A request with a valid bearer is served as today, except that the transport of the MCP SDK reads its body and the gateway no longer does. The SDK then answers 400 to a body that is not JSON, and 413 to a body over its own limit of 4 mebibytes, which stays as it is.
4. GET /healthz still answers 200 without a token. Any other path, and any other method on /mcp, still answers 404.
5. When the authenticator fails for another reason than the bearer, or the audit log cannot write the refusal, the answer is 500 with the header "Connection: close", and the body is not read. A valid bearer adds nothing of its own to the audit log.

Scenarios play outcomes 1 to 5 on a real server that listens on 127.0.0.1. The one on the missing bearer sends the headers and the first bytes of a body that it never ends, and must receive the 401 and see the connection closed all the same. It fails on the present code.

## Affected users and systems

Operators of a gateway and the MCP clients that call it. A client that sends no valid bearer now gets 401 at its first request, where it used to get the catalogue.

Code to change:

- `gateway/src/presentation/http-host.ts`: the host checks the bearer before anything else on POST /mcp, and the helper that reads the body is removed.
- A new use case in `gateway/src/application/`: it asks the authenticator whether the bearer is valid and writes the refusal to the audit log, with the time of the port `gateway/src/domain/ports.ts::Clock`.
- `gateway/src/main.ts::compose` builds that use case and hands it out beside the factory of the servers, `gateway/src/main.ts::composeNative` passes it on, and `gateway/src/main.ts::serveUntilStop` gives it to the HTTP host.
- `features/steps/gateway-native.ts`, the other caller of the HTTP host, and `features/support/srt-platform.ts`, which keeps what the composition returns for it, follow the new signature of the host.

Scenarios to add: a new feature file in `gateway/features/`, and its steps in `gateway/features/steps/`.

Documents to change: the row and the file of the brick, which becomes ready and says what was built; the diagrams drawn from that file; a new journal `docs/design/journal/448.md`, in French.

## Constraints

Scope is low. The presentation layer calls the use case of the application layer and imports nothing from the domain. The port of the authenticator and its adapter `gateway/src/infrastructure/in-memory.ts::InMemoryAuthenticator` stay as they are. The check of the token at each tool call, the quota, and the callback host of the modules, `gateway/src/presentation/callback-host.ts::createCallbackHost`, stay as they are. Write no other reader of the body. Add no dependency and no setting. The security headers of issue 323 and the edge example are not part of this change.
