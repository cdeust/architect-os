# Intent: The gateway refuses a request before it reads its body

Author: Architect OS maintainers
Status: ready

## Problem

The HTTP host of the gateway reads the whole body of every request into memory, and parses it, before anything checks the bearer token. A caller without a token can therefore make the process hold as many bytes as it sends. The bearer is checked only when a tool is called: initialize and tools/list answer a caller without a token, so the catalogue of the tools can be read by anybody who reaches the port. A body that is not JSON ends in an internal error, 500, although the fault is the caller's. The roadmap records this as the brick "The gateway refuses before it reads", still to be built (docs/technical-reference.md; docs/design/journal/274.md, lines 18 to 21).

## Proposed outcome

A POST to /mcp without a valid bearer is answered 401, with the header WWW-Authenticate: Bearer, and no byte of its body is read. This holds for every MCP method, initialize and tools/list included. The refusal is written once to the audit log, as an error UNAUTHORIZED of the subject anonymous, without a tool, since the body that names it was not read.

A request with a valid bearer is served as today. Its body is read by the transport of the MCP SDK and no longer by the gateway: a body that is not JSON is answered 400, and a body over the limit of the transport is answered 413.

GET /healthz still answers 200 without a token, and any other path still answers 404.

Scenarios play each of these answers on a real server that listens on 127.0.0.1. The one on the missing token sends a body that never ends, and is answered all the same: it fails on the present code.

## Affected users and systems

Operators of a gateway and the MCP clients that call it. In scope: gateway/src (the HTTP host, the use case that authenticates before the body is read, the audit entry, the composition root), the scenarios of the gateway, and the documents that describe the brick: its row in docs/technical-reference.md, its file docs/diagrams/architecture/bricks/gateway-refuses-first.json, which becomes ready, and the diagrams drawn from it.

## Constraints

Scope is low. The presentation layer reaches the authenticator through a use case of the application layer, never the domain. Keep the port Authenticator and its two adapters as they are. Remove the reader of the body that the gateway has of its own, and write no other. Add no dependency and no setting. The check of the token at each tool call, the quota and the callback host of the modules stay as they are. The security headers of issue #323 and the edge example are not part of this change.
