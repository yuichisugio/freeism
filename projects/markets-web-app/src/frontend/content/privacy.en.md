# Privacy Policy

Last updated: December 25, 2026. The Japanese version is the authoritative text. This English version is a translation for reference.

This Privacy Policy (the “Policy”) explains how Freeism Markets運営 (the “Operator”) collects, uses, stores, and provides user information in Freeism Markets (“Markets”).

## Article 1 (Scope) {#scope}

1. The Policy applies to information handled by Markets. You can read it at any time without logging in.
2. Information handled by Freeism Points (“Points”) and Freeism Accounts (“Accounts”), which connect to Markets, is subject to their own privacy policies.
   - Points manages point balances and the history of their changes.
   - Accounts verifies the ownership of accounts on external services and manages the results.
   - Markets receives information from Points and Accounts within the scope you allow, and uses it for auctions, settlements, and profiles.

## Article 2 (Information we collect and why) {#purposes}

### Logging in

- When you log in with Google or GitHub, we temporarily receive your ID at that provider (the “Provider ID”), name, email address, image URL, authentication tokens, and similar information in order to authenticate you.
- We do not store the email address, name, image, or email verification status we receive. We also do not store the authentication tokens after they are used to authenticate you.
- We store the Provider ID. We use it for logging in, for adding login methods, and for confirming that you are the same user. We keep it after you close your account.
- When you start logging in or linking a service, we store temporary information to verify the request that returns from the provider. When you link a service, it includes your user ID.

### Profile

- We use the display name you enter to show your profile and transactions.
- We use the external account names you register to show them on your public profile. Your GitHub account name may also be shown on winning badges.

### Points and Accounts connections

- For a Points connection, we store your Points user ID, the encrypted access token and refresh token, and the scope you allowed. We use them to search for and get the packages and evaluation criteria used for auctions, to get balances, and to debit points for settlements.
- We get point balances from Points each time they are shown. We do not store them in Markets.
- For an Accounts connection, we store your Accounts user ID, and the service name, account name, URL, and verification date of the external accounts you allowed. We use them to show your public profile. Your GitHub account name is also shown on winning badges.

### Auctions and transactions

- We store auction details (such as the title, description, reference URLs, quantity, and price conditions), bids, automatic bidding limits, watchlists, settlements, and reviews. We use them to run auctions and to confirm the results of transactions.
- We store a record when a bidder is removed from the winners in a settlement because of an insufficient balance or an inactive connection. Records of insufficient balances are shown on the public profile as the black count. The reason for the removal is shown only to that bidder.
- When you issue a verification URL for a winning claim, we turn the claim code into a value that cannot be reversed (a hash) and store it. We use it to verify the claim.
- To prevent the same operation from being processed twice, such as listing, bidding, or buying now, we store the type of operation, a hash of the request, and the result. We use them for checks for one day after the operation is finalized.

### Announcements and inquiries

- We store the text of announcements, the type and subject of automatic notifications, their recipients, and whether they have been read. We use them to inform you and to show your list of notifications.
- We store the user ID of the administrator who sent an announcement as a record of sending it.
- We use the contact details of people who contact us, the content of the inquiry, and the information needed to verify their identity to respond to inquiries and requests.

### Security and operation

- Together with the state of being logged in (the session), we store your IP address and information that shows the type of your browser or device (the User-Agent). We use them for authentication and to prevent abuse.
- To limit the number of authentication requests, we store the source IP address (the upper 64 bits for IPv6), the type of request (the URL path), the number of requests, and the time of the last request. This includes requests made while you are logged in.
- For users whose login was suspended by an administrator, we store the suspension status and, if one was given, the reason. We use them to suspend logins under the Terms of Service.
- We store whether a user has administrator rights, and use it to check who can use the administration features. We store whether an account is closed, and use it for closing and reopening accounts.
- We use records of how Markets runs (such as auction IDs, settlement IDs, results, counts, and durations) and request information recorded automatically by Cloudflare (such as the URL without its query, method, status code, source IP address, User-Agent, approximate location, and network number of the source) to investigate failures and to operate and improve the service.

## Article 3 (Who can see information) {#visibility}

1. Information about auctions, bids, reviews, and notifications is shown only within the scope defined for each feature.
2. Anyone, including people who are not logged in, can see the following on a public profile.
   - The display name and user ID
   - The stars and comments of reviews received, the display name and user ID of each reviewer, the auction title, and the date and time
   - The black count
   - External accounts verified by Accounts, and external account names registered by the user
3. On the auction screen, anyone can see the display names and user IDs of the seller and bidders, and the price, quantity, time, and method (manual or automatic) of each bid. An automatic bidding limit is shown only to the person who set it.
4. People who verify a winning claim see information about the item, the display names of the seller and the winner, the date and time of the win, and the quantity won.
5. Anyone who specifies an auction ID and a user ID can get whether that user won and the information for the winning badge. The badge information is the GitHub account name, the auction title, the date and time of the win, the auction ID, and the display names of the seller and the winner. Shields.io uses the information it gets for up to one day, so a badge may keep showing the previous information after you unlink a service, close your account, or change an account name or display name.
6. Announcements sent by administrators can be read by all active users.
7. Information needed for administration and transactions is handled only by people with the rights for each feature.
8. The Operator and administrators with the necessary rights may be able to identify a person from stored information. This also applies to the records that remain after an account is closed.

## Article 4 (External services) {#external-services}

Markets exchanges information with the following external services.

### Google and GitHub

- Purpose: logging in and adding login methods
- Information sent: authentication requests
- Information received: the authentication information described under “Logging in” in Article 2
- Their policies: [Google](https://policies.google.com/privacy), [GitHub](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement)

### Points

- Purpose: choosing packages and evaluation criteria for auctions, showing balances, and debiting points for settlements
- Information sent: requests to allow the link, user tokens, search terms used when listing, IDs of packages and evaluation criteria, and the amount to debit for each evaluation criterion
- Information received: your Points user ID, authentication tokens, information about packages and evaluation criteria, balances, and the results of settlements

### Accounts

- Purpose: showing accounts on external services
- Information sent: requests to allow the link, and Accounts user IDs
- Information received: your Accounts user ID, authentication tokens (which we do not store), and the external accounts you allowed

### Shields.io

- Purpose: creating the images of winning badges
- Information sent: when a badge is shown, Shields.io gets the badge information described in Article 3 from Markets.
- Information received: none
- Its policy: [Shields.io](https://shields.io/privacy)

### Cloudflare

- Purpose: delivering screens and the API, storing the database, protecting communication, limiting the number of requests, and processing logs
- Information sent: the content of communication with Markets and all information that Markets stores
- Information received: information about requests, such as the source IP address and approximate location
- Its policy: [Cloudflare](https://www.cloudflare.com/policies/privacy/)

## Article 5 (Handling outside Japan) {#overseas}

1. Information in Markets may be processed and stored outside Japan. Markets does not use settings that limit storage to Japan.
2. According to the official information of each service, information is handled outside Japan as follows.
   - Cloudflare: a company in the United States. It stores information mainly in the United States and the European Economic Area, and may handle it from other countries.
   - Google: processes information on servers around the world.
   - GitHub: operated by companies in the United States and the Netherlands. It stores and processes information in your region, the United States, and other countries.
   - Shields.io: does not publish the countries where it handles information.
3. You can read how each service handles information in the policies listed in Article 4.

## Article 6 (Information stored in your browser) {#browser-storage}

1. We use the following three types of cookies for logging in. All of them are sent only to the host of Markets and cannot be read by scripts on the page (HttpOnly).
   - A cookie that keeps you logged in
   - Cookies that keep up to 10 accounts logged in so that you can switch between them
   - A cookie that stores a signed value for only 5 minutes when you start logging in or linking a service
2. We store the following in the `localStorage` of your browser.
   - `freeism-language`: the display language you chose
   - `better-auth.message`: the type of event, a random ID, and the time, to tell other tabs in the same browser that the login state changed
3. We temporarily store the following in the `sessionStorage` of your browser.
   - Claim code: stored when you log in while verifying a winning claim, and removed when the verification ends.
   - Path of the screen you were viewing (including search conditions, for example): stored so that you can return to it after registering or linking Points, and removed when you open that screen, start adding another account, switch accounts, log out, or close your account.
   - Scroll positions: used to show the same position when you go back to a previous screen. They are removed when you close the tab.
4. We use these to log you in and to display screens. We do not use them to track you for advertising.

## Article 7 (Security) {#security}

The Operator does the following to protect information.

- We encrypt communication with HTTPS.
- For every operation, the server checks your authentication, administrator rights, and what you are allowed to see.
- We encrypt Points tokens before storing them.
- We turn claim codes into values that cannot be reversed before storing them.
- The logs written by Markets do not include tokens, cookies, secret keys, email addresses, balances, amounts to debit, automatic bidding limits, claim codes, or profile content.

## Article 8 (How long we keep information) {#retention}

1. A login is valid for 7 days. While you use the service, it is extended once a day to 7 days from that time. An expired login can no longer be used, and its record is deleted by a later periodic process.
2. Temporary information stored when you start logging in or linking a service is deleted when you return from the provider. If you do not return, it is deleted by a periodic process after it expires.
3. Operation logs and request information recorded automatically by Cloudflare (including source IP addresses) are deleted after Cloudflare’s retention period (up to 7 days). Records used to total counts, processing times, and similar figures, which do not include user IDs, are deleted after up to three months.
4. Records for limiting authentication requests are deleted while later requests are processed, after the limit period has passed.
5. Records that prevent double processing are deleted by a periodic process after one day has passed since the operation was finalized.
6. Notifications are kept until you delete them or close your account.
7. When you unlink Points, its tokens are deleted. Your Points user ID is kept without being published, so that the same Points user is not linked to a different Markets account. The scope you allowed and the dates and times of the link also remain.
8. If you stop sharing an external account in Accounts, it stays visible in Markets until you refresh the information or unlink Accounts on the settings screen. When you unlink Accounts, your Accounts user ID and the external accounts we got are deleted.
9. The contact details of people who contact us, the content of the inquiry, and the information used to verify their identity are kept only for the period needed to respond.
10. Other information is kept until you delete it or close your account. The next article lists the information that remains after you close your account.
11. Deleted information remains for up to 30 days in the database history used to recover from failures.

## Article 9 (After you close your account) {#closure}

1. When you close your account, we delete the following information that belongs only to you.
   - Your display name (replaced with “仮ユーザー”, shown as “Provisional user” in English)
   - External account names you registered
   - All logins
   - Tokens of Points connections
   - Accounts connections and the external accounts we got
   - Your watchlist, notifications, and automatic bidding settings
   - Administrator rights
2. The following records shared with other users remain after you close your account. In those records, your display name is shown as “Provisional user”.
   - Auctions you listed
   - Bids
   - Settlements and your black count
   - Reviews you wrote and received
   - Hashes of claim codes used to verify winning claims
   - Records of announcements you sent as an administrator
3. We keep the Provider ID and the Points user IDs you linked, without publishing them, so that we can tell you are the same user if you register again with the same Google or GitHub account. The scope you allowed and the dates and times of registration and linking also remain.
4. If an administrator suspended your login, we also keep the suspension status and, if one was given, the reason, without publishing them.

## Article 10 (Your requests) {#requests}

1. You can request notification of the purpose of use, disclosure, correction, addition, deletion, suspension of use, suspension of provision to third parties, and similar actions for the information we store about you.
2. We accept requests in the following steps.
   1. Send your request and your user ID to the email desk in [Article 11](#contact).
   2. The Operator gives you a string. Temporarily change the display name of the account to that string. This is how the Operator verifies your identity.
   3. If you cannot log in or have closed your account, the Operator tells you individually how to verify your identity.
   4. The Operator responds based on laws and regulations and on the need to keep the information, and tells you the result. If the Operator cannot meet the request, it tells you the reason.
3. The name and address of the Operator and similar details are provided without delay on request.
4. The Operator handles requests in line with the [guidelines of the Personal Information Protection Commission](https://www.ppc.go.jp/personalinfo/legal/guidelines_tsusoku/) of Japan.

## Article 11 (Contact) {#contact}

1. The name of the desk is Freeism Markets運営.
2. Inquiries that include personal information, requests under Article 10, and complaints about how personal information is handled are accepted by email: <privacy@example.invalid>
3. If points were debited for a transaction whose settlement is shown as failed, contact the same email desk with the settlement ID.
4. General questions that do not include personal information are accepted in the [Issues](https://github.com/yuichisugio/freeism/issues) of the public repository. Anyone can read Issues.

## Article 12 (Changes) {#changes}

1. Before changing the Policy, the Operator publishes the new text, a description of the changes, the effective date, and the last updated date on this page in Japanese and English.
2. Before a change takes effect, the Operator sends all users an in-app announcement with a description of the changes, the effective date, and a link to the Policy.
3. You are not asked to agree again when the Policy changes.
4. Consent to Points and Accounts connections is given on the screens of Points and Accounts.

## Changes {#history}

- December 25, 2026: The first version was created.

## Supplementary provision {#supplementary}

The Policy takes effect on YYYY-MM-DD.
