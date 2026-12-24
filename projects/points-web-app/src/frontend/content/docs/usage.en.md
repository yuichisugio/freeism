This page explains the operations and mechanisms of Points for general users and for administrators. All dates and times are shown in UTC, and target months of evaluations are also counted as UTC year-months.

## Registration and sign-in

### Registering and signing in

1. Choose "Sign in" at the top right of the screen, then choose Google or GitHub. The provider shows an account chooser every time.
2. If it is your first time, you are registered right away. By registering with the button, you agree to the [Terms of Service](/terms) and the [Privacy Policy](/privacy).
3. Right after registration, your display name is "Provisional user" and your profile is private. Set your display name and visibility on the settings screen. You can start using Points without setting them.

Your sign-in stays valid for 7 days and is extended each time you use Points. When you start signing in, what you are entering and any results you are reviewing are discarded.

### Adding sign-in methods

From "Sign-in methods" in the settings, you can add Google or GitHub accounts to your current account. You cannot add a Google or GitHub account that is already used by another Points account. If you want to use both Google and GitHub with the same account, add the second provider here before registering with it.

### Switching accounts

You can have separate accounts for each identity, such as a personal one and one for software. You can sign in to up to 10 accounts in the same browser and switch between them from the account menu with your display name at the bottom of the sidebar. On a phone, open the menu with the button at the top left of the screen. Switching reloads the whole screen and shows the home of the account you switched to. "Sign out of this account" and "Sign out of all accounts in this browser" are also in this menu.

## Connecting to Accounts and receiving evaluations

### Connecting

1. Open "Accounts connections" in the settings, choose the Accounts service to connect to, and press "Connect Accounts".
2. Authenticate in Accounts and consent to providing information to Points. In Accounts, confirm ownership of your external accounts, such as GitHub.
3. When you return to Points, you automatically receive the unclaimed evaluations and the amounts waiting for distribution addressed to you. Negative evaluations are also received and reflected in your balance.

You can connect more than one Accounts user to one Points account. Signing in to Points and connecting to Accounts are separate operations.

### Updating information and receiving

After you add external accounts in Accounts, press "Update information". Points fetches the latest list for each connection and receives the evaluations that can now be matched. With "Receive unclaimed points" for each connection, you can review what you will receive before confirming. Only external accounts whose ownership has been confirmed in Accounts are used for matching.

Evaluations you receive are fixed to you. Even if the name or owner of the external account changes later, the received evaluations do not move.

### Disconnecting

You can disconnect connections one by one. Even after disconnecting, the evaluations and points you have received and the unclaimed amounts remain, and you can receive them by connecting again. If you also want to stop Accounts from providing information, clear the selection to publish to Points in Accounts.

## Profile and visibility

The URL of your public profile is `/user-profile/{user ID}`, and it does not change when you change your display name. Under "Profile" in the settings, choose whether to publish the whole profile and each section: basic information, point list, official packages, connection information, and history. Everything is private by default. Choose whether to publish the balance and evaluation total for each evaluation criterion under "Point visibility".

The URL of a private profile shows "Page not found" even when you open it yourself. You can check all your points under "Home" and all your history under "History" regardless of the visibility settings.

## Search

From "Search" in the sidebar (before signing in or on a phone, the magnifying glass button at the top of the screen; on a keyboard, Command+K on Mac and Ctrl+K elsewhere), you can find users, evaluation criteria, and packages by name and ID. You can use it without signing in. On the search screen, you can filter by kind, status, visibility, and edit permission, and sort by name or by creation date. Private evaluation criteria and packages appear in the results only if you can manage them.

## Notifications

"Notifications" in the sidebar shows the number of unread notifications. On a phone, the bell at the top of the screen shows a mark when you have unread notifications. You receive results of evaluations and distributions, changes to your administrator roles, suspensions, reactivations, and deletions of items you manage, and announcements from administrators. Opening a notification marks it as read, and you can also mark it as unread, mark all as read, or delete it.

## Official packages and auto distribution

Under "Official packages and auto distribution" in the settings, register up to 100 packages and set the weight of each package. When you turn on auto distribution, the share you set (0 to 100%) or a fixed amount of the points you receive is distributed automatically. It is off by default. Removing the last registered package turns auto distribution off.

Even if you change the settings, distributions of transactions that started before the change use the settings as of that transaction.

## Transfers and exchanges

### Transfers

Under "Transfer" in the sidebar, specify an evaluation criterion, an amount, and the recipient's user ID, then send. You can send if the evaluation criterion allows transfers, the amount is a multiple of the criterion's minimum unit, and it is within your balance. A transfer changes only balances and does not change evaluation totals. The points may be distributed further according to the recipient's auto distribution settings.

### Exchanges

Under "Exchange" in the sidebar, specify the source and target evaluation criteria and either the "Spending limit" or the "Minimum amount to receive". You can exchange when both evaluation criteria allow exchanges and the exchange rate in that direction is active. Only an amount that fits both minimum units and the rate is exchanged, and the rest stays in the source. An exchange changes only balances and does not start auto distribution. To reverse a confirmed exchange, make a new exchange at the rate in the opposite direction at that time.

## Managing evaluation criteria and packages

### Creating and managing evaluation criteria

Anyone who is signed in can create an evaluation criterion (`/criteria/new`). The creator becomes an administrator of it. Right after creation, it is "inactive and private", transfers, exchanges, and buy-now prices are allowed, the distribution mode is "distribute from the recipient's own share", and the minimum unit is 1.

- Status: An inactive evaluation criterion cannot be used for new payments and is excluded from the sources of new distributions. Balances, history, and settings remain.
- Visibility: The profile of a private evaluation criterion shows "Page not found" to everyone, and it does not appear in general search. People who hold its points can check them and can transfer and exchange them.
- Permanent deletion: Only evaluation criteria that are not used anywhere can be deleted. If one is used, make it inactive instead.

The management screen (`/criteria/{ID}/manage`) has the tabs "Settings", "Register evaluations", "Evaluation results", "Monthly evaluation modes", "Exchange rates", "Administrators", and "Announcements".

### Registering direct evaluations

On "Register evaluations" in the management screen, enter the recipient, amount, target month (the date and time are optional), and a memo. Specify the recipient with exactly one of the following.

- External profile URLs (up to 5)
- An Accounts origin and user ID
- A kind of external service and a unique ID (for example, `github` and `12345`)
- A kind of external service and a username (for example, `github` and `alice`)

Points asks the active Accounts services in order and matches who the recipient is. People who are connected receive the evaluation right away, and evaluations for people who are not found or not connected are stored as unclaimed. If you want to fix the person, use a unique ID rather than a username.

The amount can be positive, negative, or zero. Registered evaluations cannot be changed, so to fix one, add the difference as a new evaluation. To move one to another target month, add an evaluation with the opposite sign to the original month and the correct evaluation to the new month.

### Monthly evaluation mode and automatic recalculation

For each month, you can choose "direct evaluation" or "substitute evaluation". With substitute evaluation, the evaluations of another evaluation criterion (the substitution source) for the same month are multiplied by a coefficient, and points of this criterion are granted. The coefficient can be negative or greater than 1. Settings that make the substitution relationship a cycle cannot be saved.

When you confirm a change of mode, source, or coefficient, the grants and distributions of everyone for that month are recalculated automatically, and the differences are recorded as corrections. The original records are not deleted.

### Setting exchange rates

The rate from criterion A to criterion B is set by the administrators of B, the target, in the "Exchange rates" tab. The opposite direction is set separately by the administrators of A. Rates are positive numbers and can be turned on and off.

### Creating and managing packages

Create packages at `/package/new` by combining 1 to 1,000 evaluation criteria or child packages with positive integer weights. Weights are reduced by their greatest common divisor when saved (for example, 2:6 becomes 1:3). Cycles that include the package itself cannot be saved. Right after creation, a package is "inactive and private". An inactive package is excluded from the calculation of new distributions.

### Adding administrators and sending announcements

In the "Administrators" tab of each management screen, add or remove administrators by user ID. Each item can have up to 20 administrators. From the "Announcements" tab, you can send announcements in Japanese or English (or both) to co-administrators, related users, or both. Before sending, you review the number of recipients and the content.

## Bulk operations with CSV

You can also use CSV to create and update evaluation criteria and packages, and to register direct evaluations, monthly evaluation modes, exchange rates, transfers, and exchanges in bulk. You can get a template from each screen.

- The file must be UTF-8 and comma-separated, up to 5 MiB, with up to 1,000 data rows (20 items for evaluation criteria and packages).
- When you choose a file, the server checks every row and shows the row, column, and reason for any errors. If there are no errors, you go to the review screen, and nothing is applied until you confirm.
- Column names and values use the notation of the template regardless of the display language.

## How to write amounts

Write amounts as half-width decimal numbers without commas (for example, `1234.5` or `-1.25`). The integer part can have up to 30 digits, and the fractional part up to 4 digits. `1,000`, `.5`, `1e3`, and full-width digits cannot be used. Amounts of new evaluations, transfers, and exchanges must be multiples of the evaluation criterion's minimum unit. Changing the minimum unit does not change existing balances or amounts in the history.

## How distribution works

### Distribution modes

How points are distributed depends on the setting of the evaluation criterion of the points being distributed.

- Distribute from the recipient's own share: The amount passed to others is deducted from the amount received.
- Distribute by issuing additional points: The amount received stays as it is, and the amount passed to others is newly issued.

In both modes, the evaluation total of the person distributing does not decrease.

### Calculating the allocation

1. The total to distribute is decided from the amount received and the share or fixed amount you set.
2. The registered packages are followed down to their child packages to get the share of each evaluation criterion. Inactive packages and evaluation criteria, and evaluation criteria where nobody has a positive evaluation, are excluded, and the rest are rescaled to 100%.
3. The amount for each evaluation criterion is divided among the people and recipients with positive evaluations in that criterion, according to the size of their evaluations. Recipients who have not registered or connected also receive a share, which is stored as waiting to be received.
4. Fractions are rounded down to the minimum unit, and the remainder is given in order of the largest fractions.

If not everyone can receive at least the minimum unit, that distribution does not take place and nobody receives anything. In the own-share mode, the amount set aside is deducted from the person distributing, and in the additional-issuance mode, it is not issued. This amount is not carried over.

### Redistribution and corrections

If a recipient has auto distribution turned on, they distribute further from the amount they received. When points come back to the same person, distribution continues only while the amount received keeps decreasing.

When an unclaimed evaluation is received or a monthly evaluation mode is changed, past distributions are recalculated with the settings at that time, and the differences are recorded as corrections. A correction can reduce a balance or make it negative.

## Calculation examples

### Auto distribution example

A receives an evaluation of 100 in criterion Y and distributes 30%. The package contains only criterion X, and the X evaluations are 60 for recipient B (not connected) and 40 for C. The minimum unit of Y is 1.

- Y30 is split 60 to 40: 18 goes to B (waiting to be received) and 12 to C.
- Own-share mode: A's balance is 70, B's waiting amount is 18, and C has 12, for a total of 100.
- Additional-issuance mode: A's balance is 100, B's waiting amount is 18, and C has 12, for a total of 130.

### Substitute evaluation example

The X evaluations for September are substituted into criterion Y with a coefficient of 0.5. A received X100, distributed 40 of it to B, and B redistributed 10 to C.

- Substitute evaluation uses the amount each person had before distributing.
- A receives Y50 from X100, B receives Y20 from X40, and C receives Y5 from X10.

### Exchange example

If the minimum unit of the source is 1, the minimum unit of the target is 0.1, and the rate is 0.35, one set is "2 from the source for 0.7 of the target".

- With a limit of 3, you spend 2 from the source and receive 0.7 of the target, and 1 of the limit is not used.
- If you want to receive at least 1.1, you spend 4 from the source and receive 1.4 of the target.

## Exporting and restoring data

Under "Export and restore" in the settings, press "Export JSON" to save the data related to you as one JSON file (up to 5 MiB). The file name is `points-export-{user ID}-{export date}.json`.

- Restorable settings: profile, visibility, visibility for each evaluation criterion, official packages and auto distribution, and the evaluation criteria, packages, and exchange rates you manage
- Reference data: balances, evaluation totals, point history, received notifications, connection and authorization information, the OAuth clients you manage, and monthly evaluation modes

When you choose a file under "Restore settings", the server checks its content and shows what will be created or updated. Nothing is saved until you confirm. Items with the same ID that you manage are updated, and everything else is created with new IDs. This means that restoring in another account makes copies of evaluation criteria and packages. The balances and transaction records included for reference do not change the points of the account you restore into. OAuth clients are not restored, so register them again on the Developers screen.

## Closing and reopening an account

Under "Close account" in the settings, review what will be deleted and what will remain, then close your account.

- Deleted or released: display name (it returns to "Provisional user"), description, visibility settings, Accounts connections, administrator memberships, authorizations given to external apps, official package and auto distribution settings, and received notifications
- Kept: balances (including negative balances), evaluation totals, records of evaluations and transactions, and point history

The last operable app administrator cannot close their account until another app administrator is added. If you sign in with the same Google or GitHub account after closing, the reopening screen (`/account/reopen`) opens. Reopening keeps the same user ID, balances, and records. Your profile and settings are back to their initial state, so set them again. You can receive unclaimed amounts by connecting to Accounts again.

## Operations of app administrators (appAdmin)

App administrators can manage all evaluation criteria, packages, and OAuth clients, and can use screens to send announcements to everyone (`/admin/announcements`) and to manage Accounts connections (`/admin/accounts-connections`). The first app administrator is registered by the operator with a database command.

### Calling the API

Granting and revoking app administrator roles, suspending and reactivating sign-in, and listing users have no screens, so use the standard API of the Better Auth Admin plugin.

1. Sign in to Points with an app administrator account.
2. Keep a Points screen open in the same browser and open the console of the developer tools.
3. Run `fetch()` as in the examples below. Because the request is sent from the same origin, your sign-in cookie is attached automatically.

When a request fails, the response body contains a `code`. Requests from users who are not app administrators are rejected.

### Granting and revoking app administrators

Set `role` to the string `"appAdmin"` (grant) or `"user"` (revoke).

```js
const response = await fetch("/api/auth/admin/set-role", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ userId: "target user ID", role: "appAdmin" }),
});
console.log(response.status, await response.json());
```

- There can be up to 20 app administrators. Exceeding this returns `409 ADMIN_LIMIT_REACHED`.
- You can grant the role only to users who have not closed their account and whose sign-in is not suspended. Otherwise, `409 ADMIN_TARGET_UNAVAILABLE` is returned.
- A revocation that would leave no operable app administrator (one who has not closed their account and whose sign-in is not suspended) is rejected with `409 ADMIN_CHANGE_LAST_ADMIN`. Add another app administrator first.
- Sending `role` as an array returns `400 VALIDATION_ERROR`.
- The user whose role changed receives a notification.

### Suspending and reactivating sign-in

```js
await fetch("/api/auth/admin/ban-user", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ userId: "target user ID" }),
});

await fetch("/api/auth/admin/unban-user", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ userId: "target user ID" }),
});
```

- A suspension has no end date. Sending an end (`banExpiresIn`) returns `400 VALIDATION_ERROR`. Reactivate explicitly with `unban-user`. You cannot suspend yourself.
- A suspension ends all of the user's sign-ins and rejects sign-in, the user's own API, operations by external apps on the user's behalf, and token refreshes. In auction settlements, debits from that user are also rejected with `AUTHORIZATION_UNAVAILABLE`.
- During a suspension, the user's administrator memberships, visibility settings, authorizations given to external apps, and transaction records remain. Receiving evaluations, distributions, and transfers, and auto distribution by the user's settings, continue.
- After reactivation, the user signs in again. Valid authorizations given to external apps can be used as they are.

### Listing users

You can get the list of app administrators and the list of users whose sign-in is suspended. Only the following two filters are available.

- App administrators: `filterField=role` and `filterValue=appAdmin`
- Suspended users: `filterField=banned` and `filterValue=true`

```js
const params = new URLSearchParams({
  filterField: "banned",
  filterValue: "true",
  sortBy: "createdAt",
  sortDirection: "desc",
  limit: "20",
  offset: "0",
});
const response = await fetch(`/api/auth/admin/list-users?${params}`);
const { users, total } = await response.json();
console.log(total, users);
```

- Omit `filterOperator` or set it to `eq`.
- To search by name, add `searchField=name` and `searchValue`. `sortBy` can be `name` or `createdAt`.
- Any other filter, search, or sort, and requests without a filter, return `400 VALIDATION_ERROR`.

## Frequently asked questions

- My balance became negative. Do I have to pay it back?: A balance can become negative because of negative evaluations or corrections, but that alone does not create any obligation to pay cash. While a balance is negative, you cannot use operations that spend it, such as transfers and exchanges.
- I connected but cannot receive evaluations: In Accounts, check that you have confirmed ownership of that external account and allowed it to be provided to Points, then press "Update information".
- I registered a wrong evaluation: Registered evaluations cannot be changed. Add the difference as a new evaluation.
- Auto distribution did not happen: Points are not distributed when auto distribution is off, when the amount received is no more than the minimum unit, when nobody has a positive evaluation, or when not everyone can receive at least the minimum unit.
- Does closing my account clear a negative balance?: No. When you reopen it, you keep the same balance.
- Can I send the rest of an unfinished confirmation from another browser?: No. The information needed to continue is stored in the browser where you confirmed. The server also continues distributions and corrections in a process that runs once a day.

## What to do when something fails

- "The content changed after you reviewed it" (`409 CONFIRMATION_CHANGED`): The latest content is shown, so check it and confirm again.
- "The content was updated by another operation" (`409 VERSION_CONFLICT`): Load the latest content and enter it again if needed.
- Rate limit (`429`): Confirm again after the waiting time shown (about 60 seconds). What you entered is kept.
- Communication failures and server failures (`5xx`): Confirm again without changing the content. It is treated as the same operation, so it is not applied twice.
- Processing stopped partway (`INCOMPLETE`): While the screen is open, the rest is sent automatically. If you closed it, the rest is sent when you open the same screen within 24 hours.
- A CSV stopped at a row partway through: The number of the last confirmed row is shown. Choose the same file again to continue, or cancel. To send a new request, use a file with only the remaining rows.
- Accounts cannot be reached (`DEPENDENCY_UNAVAILABLE` and similar): Nothing has been applied. Try again later.
- Closed account (`ACCOUNT_CLOSED`): Reopen your account from the reopening screen.
- Your sign-in is suspended: Contact the operator.

When you make an inquiry, include the request ID shown on the screen (a value starting with `req_`). General inquiries are accepted at [Issues](https://github.com/yuichisugio/freeism/issues).
