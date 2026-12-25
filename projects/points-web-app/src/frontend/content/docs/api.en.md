This page explains how external apps use the Points API. The origin in the examples is the production origin `https://points.freeism.app`. Run the API in your own development environment. You cannot send requests from this page.

## Overview

- The base of the API is `{origin}/api/v1`.
- You can get the OpenAPI 3.2 document of the API from `/openapi.json`. You can use it to generate types for requests and responses.
- The list of operations is shown automatically below this page, from the OpenAPI document.
- External apps call the API from their own backend. The app's screens receive results through that backend.
- For authentication, the API uses an OAuth access token authorized by the user and a proof of possession of a key with DPoP.

## Public reads and operations that need authorization

The operations of the API fall into the following two kinds. You can check which kind an operation is with `security` in the OpenAPI document.

- Public reads: Reads of published information, such as searching and the profiles of users, evaluation criteria, and packages. You can call them without authentication. If you attach an access token with `points:read`, private information that the user can view or manage is also returned. If the attached token or DPoP proof is invalid, even a public read returns `401 INVALID_ACCESS_TOKEN`.
- Operations that need the user's authorization: Reads of the user's own balances, notifications, and settings, and changes such as evaluations, transfers, and exchanges. They need an access token with the scopes required by the operation and a DPoP proof.

The following operations are accepted only with a sign-in to the Points screens (a cookie session), and external apps cannot call them.

- Managing OAuth clients
- Closing and reopening an account
- Checking before the consent screen is shown

This example calls the public search without authentication.

```sh
curl -X QUERY https://points.freeism.app/api/v1/search \
  -H "Content-Type: application/json" \
  -d '{"q":"OSS","types":["EVALUATION_CRITERION"]}'
```

## Registering an app

Sign in to Points and register your app as an OAuth client under "Developers" (`/settings/developer`) in the settings. A Client ID is issued when you register.

- The app name (1 to 100 characters), redirect URLs (1 to 10), and public keys are required. The homepage URL and description are optional.
- Redirect URLs must use HTTPS. For local development, you can also register HTTP URLs whose host is `localhost`, `127.0.0.1`, or `[::1]`. HTTPS URLs with these hosts cannot be registered. The `redirect_uri` of an authorization request must exactly match a registered URL.
- Public keys are registered as a JWKS in the form `{"keys":[...]}`, with 1 to 10 keys. Each key is a public key with `kty: "OKP"` and `crv: "Ed25519"`, and has a `kid`. If you add `alg`, use `EdDSA`. If you add `use`, use `sig`. Do not include the private key (`d`).
- Keep the private keys only in your backend.
- One person can be an administrator of up to 5 clients.

The client itself updates its public keys with `POST /api/auth/oauth2/client/rotate-keys`. Send a JSON body with a `client_assertion` signed with the current key (its `aud` is the URL of this endpoint), the `client_assertion_type` (`urn:ietf:params:oauth:client-assertion-type:jwt-bearer`), and the whole new JWKS as `jwks`. Keys you do not send become invalid immediately, so first send the old and new keys together, switch to the new key, and then send only the new key.

## Scopes

Each scope does not include any other scope. Request every scope you need. Consent to a scope alone does not give administrative permissions the user does not have or access to other people's private information.

- `openid`: Identifies the Points user. The `sub` of the access token is the Points user ID.
- `profile`: Provides the user's display name. It is provided even if the profile is private.
- `offline_access`: Issues a refresh token so that the connection can continue while the user is away.
- `points:read`: Read operations, including reads that use administrator permissions. This covers private information in public reads, the user's own balances, notifications, JSON export, evaluation results, sent announcements, and so on.
- `points:edit`: Changes that do not use administrator permissions. This covers the profile and visibility settings, creating evaluation criteria and packages, official package and auto distribution settings, transfers, exchanges, receipts, marking notifications as read and deleting them, restoring settings, and debits for auction settlements.
- `points:admin`: Changes that use administrator permissions. This covers updating and deleting evaluation criteria and packages, exchange rates, adding and removing administrators, registering direct evaluations, monthly evaluation modes, sending announcements, and managing Accounts connections.

A `QUERY` that checks before a confirmation needs the same scopes as the confirmation. CSV for evaluation criteria and packages and restoring settings need `points:edit`, and also need `points:admin` if they update or delete existing evaluation criteria or packages or include exchange rates. If a scope is missing, `403 INSUFFICIENT_SCOPE` is returned.

## Connecting with an authorization code and PKCE

A connection starts only through the authorization code flow in the user's browser. First, fetch the following discovery documents and check that `issuer` matches the origin you connect to and that each endpoint is on the same origin.

- `{origin}/.well-known/openid-configuration`
- `{origin}/.well-known/oauth-authorization-server`
- `{origin}/.well-known/oauth-protected-resource/api/v1`

### Authorization request

Send the user's browser to the `authorization_endpoint` in the discovery document. Set `resource` to the base of the API and `code_challenge` to the PKCE S256 value.

```text
https://points.freeism.app/api/auth/oauth2/authorize
  ?response_type=code
  &client_id=CLIENT_ID
  &redirect_uri=https%3A%2F%2Fapp.example.com%2Fcallback
  &scope=openid%20profile%20offline_access%20points%3Aread%20points%3Aedit
  &resource=https%3A%2F%2Fpoints.freeism.app%2Fapi%2Fv1
  &code_challenge=CODE_CHALLENGE
  &code_challenge_method=S256
  &state=STATE
  &nonce=NONCE
```

Points asks the user to sign in if needed and shows the app information and what will be delegated on the consent screen (`/oauth/consent`). When the user approves, a one-time `code`, `state`, and `iss` are returned to `redirect_uri`. Check that `state` matches the value you sent and that `iss` matches the `issuer` in the discovery document. If the user declines, `error=access_denied` is returned.

### Exchanging the code for tokens

From your backend, send the code to the `token_endpoint` in the discovery document. Attach a `client_assertion` for client authentication and a DPoP proof.

```http
POST /api/auth/oauth2/token HTTP/1.1
Host: points.freeism.app
Content-Type: application/x-www-form-urlencoded
DPoP: eyJ0eXAiOiJkcG9wK2p3dCIsImFsZyI6IkVkRFNBIiwiandrIjp7Li4ufX0...

grant_type=authorization_code
&code=AUTHORIZATION_CODE
&redirect_uri=https%3A%2F%2Fapp.example.com%2Fcallback
&code_verifier=CODE_VERIFIER
&resource=https%3A%2F%2Fpoints.freeism.app%2Fapi%2Fv1
&client_id=CLIENT_ID
&client_assertion_type=urn%3Aietf%3Aparams%3Aoauth%3Aclient-assertion-type%3Ajwt-bearer
&client_assertion=eyJhbGciOiJFZERTQSIsImtpZCI6ImtleS0xIn0...
```

```json
{
  "access_token": "eyJhbGciOiJFZERTQSIsInR5cCI6ImF0K2p3dCJ9...",
  "token_type": "DPoP",
  "expires_in": 900,
  "refresh_token": "REFRESH_TOKEN",
  "scope": "openid profile offline_access points:read points:edit",
  "id_token": "eyJhbGciOiJFZERTQSJ9..."
}
```

Check that the scopes you received and whether a refresh token was issued match what you requested. The access token is a JWT signed with Ed25519 (`typ: at+jwt`) and is valid for up to 15 minutes.

### Refreshing and revoking tokens

- When the access token expires, send `grant_type=refresh_token` and `refresh_token` with the same client authentication and the same DPoP key.
- The refresh token changes each time it is used. A connection that has not been refreshed for 90 days needs authorization again.
- If you could not receive the response with the new tokens, you can resend the same request within 30 seconds. Any other reuse of an old refresh token is treated as improper reuse, and all refresh tokens of that app and user are revoked.
- When you stop the connection, revoke the refresh token with `POST /api/auth/oauth2/revoke`.
- Users can withdraw their consent under "Authorized apps" in the settings. When they do, the refresh token is revoked and issued access tokens can no longer be used.
- If the user has closed their account or their sign-in is suspended, exchanging and refreshing tokens is rejected with `invalid_grant`.

## Client authentication (private_key_jwt)

When getting, refreshing, and revoking tokens, send a JWT signed with the private key that matches your registered public key as `client_assertion`.

```json
{
  "header": { "alg": "EdDSA", "kid": "key-1", "typ": "JWT" },
  "payload": {
    "iss": "CLIENT_ID",
    "sub": "CLIENT_ID",
    "aud": "https://points.freeism.app/api/auth/oauth2/token",
    "iat": 1788253200,
    "exp": 1788253260,
    "jti": "5f0c2a6e-8d43-4c47-9b0e-0a8d3c1f9e21"
  }
}
```

- `iss` and `sub` are the Client ID, and `aud` is the absolute URL of the endpoint you send it to.
- Set `exp` to about 60 seconds after `iat`, and use a random value for `jti` every time.
- Sign with `EdDSA`, and set `kid` to the ID of the registered key.

## DPoP

An access token is bound to the DPoP key used to get it. Use the same DPoP key to get tokens, call the API, get user information, and refresh tokens. The DPoP key can be an Ed25519 key separate from the key for `private_key_jwt`.

### Creating a DPoP proof

A DPoP proof is a JWT you create for each request.

- Header: `typ` is `dpop+jwt`, `alg` is `EdDSA`, and `jwk` is the DPoP public key.
- `htm`: The HTTP method of the request. For a `QUERY` request, use `QUERY`.
- `htu`: The URL of the request, without the query and the part after `#`.
- `iat`: The time it was created.
- `jti`: A random value every time. Reusing the same proof is rejected.
- `ath`: In requests that send an access token (the Points API and getting user information), the SHA-256 of the access token encoded in base64url. Do not include it when obtaining or refreshing tokens.

The following example creates a proof with Node.js and the `jose` library.

```ts
import { exportJWK, SignJWT } from "jose";

const dpopKeys = await crypto.subtle.generateKey({ name: "Ed25519" }, false, ["sign", "verify"]);
const dpopPublicJwk = await exportJWK(dpopKeys.publicKey);

async function createDpopProof(method: string, url: string, accessToken?: string) {
  const ath = accessToken
    ? Buffer.from(
        await crypto.subtle.digest("SHA-256", new TextEncoder().encode(accessToken)),
      ).toString("base64url")
    : undefined;
  return new SignJWT({ htm: method, htu: url, jti: crypto.randomUUID(), ath })
    .setProtectedHeader({ typ: "dpop+jwt", alg: "EdDSA", jwk: dpopPublicJwk })
    .setIssuedAt()
    .sign(dpopKeys.privateKey);
}
```

### Example API call

Send `Authorization: DPoP {access token}` and `DPoP: {proof}`. This example gets the user's own balances.

```ts
const url = "https://points.freeism.app/api/v1/me/point-balances";
const response = await fetch(url, {
  method: "QUERY",
  headers: {
    Authorization: `DPoP ${accessToken}`,
    DPoP: await createDpopProof("QUERY", url, accessToken),
    "Content-Type": "application/json",
    Accept: "application/json, application/problem+json",
  },
  body: "{}",
});
```

```json
{
  "data": [
    {
      "evaluationCriterionId": "V1StGXR8_Z5jdHi6B-myT",
      "name": "Growth of open source",
      "status": "ACTIVE",
      "minimumUnit": "1",
      "balance": "1234.5"
    }
  ],
  "meta": { "requestId": "req_550e8400-e29b-41d4-a716-446655440000" }
}
```

### Getting user information

Send `GET` to the `userinfo_endpoint` in the discovery document with the same `Authorization: DPoP` and a DPoP proof for that URL. `openid` is required. If the user consented to `profile`, the display name is in `name`. Identify users by the `sub` of the access token. Do not associate users by email address or display name.

## Request and response formats

### The QUERY method

Reads in the Points API, and checks and estimates before a confirmation, use the HTTP `QUERY` method with the conditions in a JSON body. Send `{}` even when there are no conditions. `QUERY` is a safe and idempotent query and does not confirm any business change. Changes use `POST`, `PUT`, `PATCH`, and `DELETE`. However, badges (`.../badge`) are read with `GET` so that Shields.io can read them.

- A JSON body needs `Content-Type: application/json`. A missing header or a syntax error returns `400`, other formats return `415`, and invalid values return `422`.
- Amounts are sent and received as decimal strings, not JSON numbers (for example, `"1.25"`). The integer part can have up to 30 digits, and the fractional part up to 4 digits.
- The body limit is 256 KiB in general, 5 MiB for restoring settings, and 1 MiB for settlements and direct evaluations. Exceeding it returns `413`.
- CSV operations send the file as `file` in `multipart/form-data`. A CSV file can be up to 5 MiB.
- For lists, specify the page with `page` (starting at 1) in the body.

### Success responses

A success body is `application/json`, with the result in `data` and supplementary information in `meta`. `meta.requestId` is the request ID, and the same value is in the `X-Request-Id` header. The `meta` of a list contains `page`, `pageSize`, `hasPrevious`, and `hasNext`. Only badges return a body in the form of a Shields.io endpoint without wrapping it in `data` and `meta`.

### Error responses

A failure body is Problem Details in `application/problem+json`. It always contains `type`, `title`, `status`, `code`, and `requestId`. Use `code`, whose values are stable, to branch your handling. Input errors are returned together in the `errors` array.

```json
{
  "type": "https://points.freeism.app/problems/validation-failed",
  "title": "Validation failed",
  "status": 422,
  "code": "VALIDATION_FAILED",
  "requestId": "req_550e8400-e29b-41d4-a716-446655440000",
  "errors": [
    {
      "row": 2,
      "field": "amount",
      "code": "INVALID_AMOUNT",
      "message": "Enter a value in the documented format."
    }
  ]
}
```

The main values of `code` are as follows.

- `401 AUTHENTICATION_REQUIRED` and `401 INVALID_ACCESS_TOKEN`: Authentication is missing or invalid. The `WWW-Authenticate` header shows the authentication methods you can use. Tokens of users whose sign-in is suspended or whose consent was withdrawn also return `INVALID_ACCESS_TOKEN`.
- `403 INSUFFICIENT_SCOPE`: A scope is missing.
- `403 PERMISSION_DENIED`: You do not have permission to operate on the item.
- `403 ACCOUNT_CLOSED`: The user has closed their account.
- `404 RESOURCE_NOT_FOUND`: The item does not exist, or it is a private item you cannot view.
- `409 VERSION_CONFLICT`: The `expectedVersion` you sent differs from the current `version`.
- `409 CONFIRMATION_CHANGED`: The content changed after the check. Start again from the check.
- `409 IDEMPOTENCY_KEY_REUSED`: You sent different content with the same `Idempotency-Key`.
- `409 INSUFFICIENT_BALANCE`: The balance is not enough.
- `429 RATE_LIMITED`: You exceeded the rate limit.
- `502`, `503`, or `504 DEPENDENCY_UNAVAILABLE`: An external service could not be reached.

## Preventing duplicate processing and resending

### Idempotency-Key

Creating evaluation criteria and packages, direct evaluations, monthly evaluation modes, transfers, exchanges, receipts, confirming CSV, sending announcements, restoring settings, and settlements need the `Idempotency-Key` header. Without it, `400 IDEMPOTENCY_KEY_REQUIRED` is returned.

- Use a new value, such as a UUID, for each new operation.
- If you do not know the result, for example because of a communication failure, resend the same content with the same key. A resend within 24 hours after completion returns the first result and is not processed twice.
- When you change the content, use a new key.
- Updates and deletions of items that have a `version` use `expectedVersion` instead of a key to prevent applying a change twice.

### Checking and confirming

For operations that have a checking `QUERY` (`.../preview`), such as direct evaluations, transfers, exchanges, and receipts, first send the check, then send the confirming request with the `validationHash` from its response. If the result at confirmation differs from the check, `409 CONFIRMATION_CHANGED` is returned. Start again from the check.

### Resending unfinished requests

A confirmation that involves distributions or corrections may stop just before a processing limit. In that case, the main part of the operation is already confirmed, the response is still the usual success (`200` or `201`), and `data.completion` is `INCOMPLETE`.

- Resend the same request with the same `Idempotency-Key` until it becomes `COMPLETED`. Each resend moves the rest forward.
- Use about 3 seconds between resends, and lengthen the interval while the progress (the `data` of the response) does not change. For `429`, wait for the number of seconds in `Retry-After`.
- The server also continues distributions and corrections in a process that runs once a day. What remains only in the request body, such as the remaining rows of a CSV, moves forward only by resending.
- If a CSV stops partway, the last confirmed row is returned in `lastCompletedRow`.

## Auction settlements

Auction apps such as Markets send the debits of all winning bidders of one auction together with `POST /api/v1/settlement-debits`. Put each winner's access token with `points:edit` and a DPoP proof for this request made with that token (`htm` is `POST`, and `ath` is the value for that winner's token) in the body. Cookies and the Authorization header are not used.

```json
{
  "winners": [
    {
      "accessToken": "access token of winner 1",
      "dpopProof": "DPoP proof of winner 1",
      "components": [{ "evaluationCriterionId": "V1StGXR8_Z5jdHi6B-myT", "requiredAmount": "60" }]
    },
    {
      "accessToken": "access token of winner 2",
      "dpopProof": "DPoP proof of winner 2",
      "components": [{ "evaluationCriterionId": "V1StGXR8_Z5jdHi6B-myT", "requiredAmount": "30" }]
    }
  ]
}
```

- `Idempotency-Key` is required. If you do not know the result, resend with the same order of `winners`, the same amounts, and the same key.
- All tokens must belong to the same Client ID. Otherwise, `403 ACCESS_TOKEN_CLIENT_MISMATCH` is returned.
- If the authorization of even one winner cannot be used, or the total required from the same user exceeds their balance, nothing is debited from anyone. The positions and reasons of the rejected winners are in `rejectedWinners`.
- If any specified evaluation criterion is inactive, `409 EVALUATION_CRITERION_INACTIVE` is returned, and if one does not exist, `404 RESOURCE_NOT_FOUND`.
- On success, `data.status` is `DEBITED`. The debited points are consumed and are not added to the seller. The auction app issues receipt numbers.

## Rate limits

APIs other than authentication allow up to 600 requests in total per 60 seconds for the same actor. Reads, checks, and confirmations are counted together.

- Requests from external apps are counted per pair of user and Client ID.
- A settlement counts as one request for the calling Client ID. The number of winners is not counted.
- Public reads without authentication are counted per source IP address.

When exceeded, `429 RATE_LIMITED` and `Retry-After: 60` are returned. Wait and then retry. Authentication processes such as sign-in and issuing tokens have separate limits.
