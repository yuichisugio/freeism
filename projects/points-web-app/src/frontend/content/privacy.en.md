This Privacy Policy (the "Policy") sets out how Freeism Points Operations (the "Operator") obtains, uses, stores, and provides information about users in Freeism Points (the "Service"). The Japanese version of the Policy is the authoritative text, and this English version is a translation for reference. If the two versions differ, the Japanese version prevails.

## Article 1 (Scope)

1. The Policy applies to information that the Service obtains, uses, stores, and provides.
2. Freeism Accounts ("Accounts") and Freeism Markets ("Markets") are governed by their own privacy policies. The Policy sets out the role of the Service and how it handles information when it works with those services.

## Article 2 (Information We Obtain)

In providing the Service, the Operator obtains the following information.

1. Authentication information: At sign-in, the Service temporarily receives from Google and GitHub the account ID at the provider, name, email address, image URL, email verification status, and an ID token, access token, and refresh token. Of these, the Service stores only the kind of provider and the account ID, which does not change. It does not store the provider's actual email address, name, image, or email verification status. The ID token is used to verify the authentication, and no token is stored after the authentication is processed.
2. Substitute email address: As a value required by the authentication system, the Service stores a substitute email address (with the `.invalid` domain) generated from the kind of provider and the account ID in a form that cannot be turned back into the original ID without the key. This address is not used to identify or contact the user.
3. Information entered by the user: display name, description, visibility settings of the profile and its sections, visibility settings of amounts for each evaluation criterion, registered official packages and their weights, and auto distribution settings. Information about evaluation criteria, packages, and OAuth clients the user created as an administrator.
4. Evaluation information registered by administrators: the kind and identifier of the recipient (external profile URLs, an Accounts origin and user ID, or a kind of external service with a unique ID or username), the amount, the target month, and a memo. Evaluations for people who have not registered with the Service or not connected to Accounts are also stored as unclaimed evaluations.
5. Information received from Accounts: within the scope the user has permitted, the Accounts user ID, the list of external accounts (service name, username, display name, unique ID, URL, link date, verification status, verification method, verification date, the date and result of the latest check, and the URL of the verification evidence), the results of matching recipients, and when they were fetched.
6. Point records: balances, evaluation totals, and records of grants, distributions, transfers, exchanges, settlements, and corrections. For settlements, the Client ID of the external app that requested the settlement is also recorded.
7. Notification information: the text, recipients, and read status of announcements, and the content of notifications about processing results.
8. Information on authorizations of external apps: the Client ID, scopes, and consent date of external apps the user has consented to, and records of tokens issued to them.
9. Inquiry information: contact details and content of inquiries, and identity verification information needed to respond.
10. Communication and device information: the IP address and User-Agent of each signed-in session. For limiting the number of requests that are not signed in, the Service uses the source IP address confirmed by Cloudflare. For limiting the number of requests to authentication paths such as sign-in, the Service stores the source IP address (the upper 64 bits for IPv6), the path, the number of requests, and the time of the last request, including for signed-in requests.
11. Operational information: in the structured logs the Service outputs, the names, results, codes, counts, and durations of processes, and a request ID for each request.
12. Request information that Cloudflare records automatically: for each request to the Service, the URL (including the query), method, status code, User-Agent, approximate region of the source, network number (ASN), processing time, and similar details.
13. Usage restriction information: for a user whose sign-in an app admin has suspended, the suspension status and, if specified, its reason.

## Article 3 (Purposes of Use)

The Operator uses the information it obtains for the following purposes.

1. The account ID at the provider is used for sign-in, for linking sign-in methods, and for associating the user with the same person in the Service.
2. Information entered by the user is used to display the profile and to perform processes the user has set up, such as auto distribution.
3. Evaluation information registered by administrators is used to match contributors and to grant, receive, and automatically correct evaluations.
4. Information received from Accounts is used for matching, for associating it with the user, and for displays and external connections the user has permitted.
5. Point records are used to calculate points and to check the results of transactions.
6. Notification information is used to inform users and to show the list of notifications.
7. Information on authorizations of external apps is used to let external apps work within the scope the user has permitted, and to let the user review and withdraw it.
8. Inquiry information is used to respond to inquiries and to requests from the user.
9. Communication and device information is used for authentication and to prevent misuse.
10. Operational information and request information that Cloudflare records automatically are used to investigate failures and to operate and improve the Service.
11. Usage restriction information is used to suspend sign-in under the Terms of Service.

## Article 4 (Scope of Publication and Sharing)

1. Information published to the public is limited to the visibility the user has chosen. The visibility of the whole profile, the basic information, the point list, official packages, connection information, and history, and of the balance and evaluation total for each evaluation criterion, is private by default.
2. Information needed for administrative operations and transactions is handled based on the permissions of each feature. For example, administrators of an evaluation criterion can see the recipients, amounts, and memos of evaluations registered for that criterion.
3. The text of an announcement from an administrator is shared with the recipients the administrator specified. The names of items shown in notifications are limited to names the recipient could view when the notification was sent.
4. Operators and administrators with the relevant permissions may be able to identify a user from the stored sign-in associations or the recipient information of evaluations. This also applies after the account is closed.

## Article 5 (Information Exchanged with External Services)

The Operator exchanges the following information with the external services below, as needed for each purpose.

### Google

- Purpose: sign-in and linking sign-in methods
- Information sent: authentication requests (including a request to choose an account)
- Information received: the authentication information in Article 2, item 1

### GitHub

- Purpose: sign-in and linking sign-in methods
- Information sent: authentication requests (including a request to choose an account)
- Information received: the authentication information in Article 2, item 1

### Accounts

- Purpose: connecting the user with Accounts, matching contributors, and receiving unclaimed evaluations
- Information sent: authorization requests for the connection, identifiers for matching recipients of evaluations (external profile URLs, Accounts user IDs, or a kind of external service with a unique ID or username), and the Accounts user ID of the user whose list of external accounts is fetched
- Information received: identity information and the list of external accounts the user has permitted, and the results of matching recipients

### External apps

- Purpose: use of the API of the Service by external apps the user has authorized, including Markets
- Information sent: information allowed by the scopes the user consented to and the permissions of the API. If the user consented to `profile`, this includes the user's display name. The consent screen states that the display name is provided even if the profile is private.
- Information received: authorization requests and API requests. For settlements by Markets and other apps, the evaluation criteria and required amounts for each winning bidder

### Cloudflare

- Purpose: delivering the Service, storing data in the database, protecting communications, limiting the number of requests, and processing operational logs
- Information exchanged: the content of communications with the Service, the information in Article 2 stored in the database, and the information in Article 2, items 10 through 12

## Article 6 (Provision to Third Parties)

The Operator does not provide personal information to third parties without the user's consent, except for display within the visibility the user has chosen, provision to external apps the user has authorized, the exchanges with external services set out in Article 5, and cases based on laws and regulations.

## Article 7 (Handling Outside Japan)

Cloudflare, which the Service uses, may handle information at locations including outside Japan. For how Cloudflare handles information, see [Cloudflare's Privacy Policy](https://www.cloudflare.com/policies/privacy/).

## Article 8 (Information Stored in the Browser)

The information the Service stores in the browser is as follows. All of it is used to manage the sign-in state and settings for display and operations. None of it is for tracking for advertising purposes.

1. Authentication cookies: There are the following three kinds. All of them are sent only to the host of the Service and cannot be read by JavaScript (`HttpOnly`).
   - Session cookie: Used to manage the sign-in state. It expires together with the session.
   - Multiple account cookies: For switching accounts, the session of each account signed in on the same browser is stored, up to 10. Each expires together with its session.
   - Sign-in start cookie: A signed value is stored to confirm that a sign-in or connection request matches its return. It expires in 5 minutes.
2. Display language: The chosen language (`ja` or `en`) is stored in `freeism-language` in `localStorage` of the same browser.
3. Unfinished confirmation requests: Before a confirmation request is sent, the user ID, the kind of operation, the path, the `Idempotency-Key`, the request body (for CSV, a confirmation hash and the number of rows instead of the file content), and the time it was saved are stored in `freeism-incomplete-operations` in `localStorage` of the same browser.
   - The request is removed when the confirmation is completed, when it fails in a way that cannot be resent, or when the user cancels it.
   - A request left saved when the screen was closed is resent when the same screen is opened within 24 hours. Requests older than 24 hours (except CSV) are removed the next time a confirmation screen is opened.
   - A CSV request is resent when the user selects the same file again.
4. Notice of sign-in state changes: To tell other tabs of the same browser that the sign-in state has changed, the kind of event, a random ID, and the time are written to `better-auth.message` in `localStorage`.

## Article 9 (Security Measures)

The Operator takes the following measures to prevent leakage, loss, or damage of the information it obtains.

1. It protects communications with HTTPS, authenticates users, and checks administrative permissions and visibility.
2. Operational logs output by the Service do not include tokens, cookies, email addresses, identifiers of evaluation recipients, or profile text. They record the names, results, codes, counts, and similar details of processes.
3. Refresh tokens issued to external apps are stored as hashes. Private keys used for signing and connections are stored encrypted.

## Article 10 (Retention Periods and Handling After Closing an Account)

1. A sign-in state (session) expires 7 days after it was last extended. Session records, including the IP address and User-Agent, are deleted on sign-out, and expired records are deleted by a process that runs once a day. The expiration of a session and the time when stored information is deleted are separate.
2. Processing results stored to prevent the same confirmation request from being processed twice are deleted after 24 hours have passed since the process completed.
3. Operational logs and request information that Cloudflare records automatically are deleted after the retention period of Cloudflare (up to 7 days).
4. Unclaimed evaluations are retained without a time limit so that they can be received or automatically recalculated later.
5. Notifications are retained without a time limit and are deleted when the user deletes them or closes their account.
6. Records for limiting the number of requests to authentication paths are deleted during the processing of a later request after the limit period has passed.
7. When a user closes their account, the Operator handles it as follows.
   - It stops publishing the profile and returns the display name entered by the user to a provisional name, the description to empty, and the visibility settings to private.
   - It deletes the connections with Accounts.
   - It releases official package registrations and auto distribution by switching to settings with zero packages and auto distribution turned off.
   - It deletes notifications the user received and their read status.
   - It revokes authorizations given to external apps.
   - It removes app admin permissions and administrator memberships of evaluation criteria, packages, and OAuth clients.
   - It deletes all sign-in states (sessions).
8. After an account is closed, the Operator retains the following information.
   - Records of evaluations and receipts, records of confirmed transactions, balances including negative balances, evaluation totals, point history, and the history of calculation settings needed to correct past results
   - Sign-in associations that identify the same person (the kind of provider and account ID, and the substitute email address). These are not published.
   - Recipient identifiers and memos of evaluations registered by administrators. These are retained within the scope of administrative permissions.

## Article 11 (Requests for Disclosure and Other Actions)

1. Users can request the Operator to notify them of the purposes of use of their retained personal information, and to disclose, correct, add to, delete, suspend the use of, erase, or stop providing to third parties such information.
2. Requests are accepted at the private email contact in Article 12. After confirming the identity of the requester, the Operator responds based on the law and the need to retain the information.
3. If the Operator cannot respond to a request, it tells the user the reason.
4. The Operator answers without delay, upon request, the matters required by law, such as the name and address of the Operator and, for a corporation, the name of its representative.
5. The Operator handles personal information in line with the [guidelines of the Personal Information Protection Commission](https://www.ppc.go.jp/personalinfo/legal/guidelines_tsusoku/).

## Article 12 (Contact)

1. The name of the contact is "Freeism Points Operations".
2. General inquiries that do not include personal information are accepted at [Issues](https://github.com/yuichisugio/freeism/issues) of the public repository. What you write in Issues is public, so do not include personal information.
3. Inquiries that include personal information and the requests in Article 11 are accepted at the private email contact [privacy@example.invalid](mailto:privacy@example.invalid).

## Article 13 (Notice of Changes)

1. When the Operator changes the Policy, it posts the changed text, a description of the changes, the effective date, and the updated date on this page in both Japanese and English before the effective date.
2. Before the effective date, the Operator also posts an announcement of the change, common to all users, to each user's list of announcements in the Service. The announcement shows a description of the changes, the effective date, and a link to this page.
3. Users are not asked to consent again because of a change to the Policy. Consent to connecting with Accounts and to providing information to external apps is handled in each of those features.
4. The effective date of the Policy is shown in the supplementary provisions, and the last updated date is shown on this page.

## Supplementary Provisions

The Policy takes effect on YYYY-MM-DD.
