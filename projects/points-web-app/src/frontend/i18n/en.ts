import type { Messages } from "./messages";

/**
 * 英語の辞書。
 * @see ./messages.ts
 */
export const en = {
  format: {
    approximately: "≈",
  },
  common: {
    close: "Close",
  },
  notFound: {
    title: "Page not found",
    description: "Check that the URL is correct.",
    backToHome: "Back to home",
  },
  staticPages: {
    terms: "Terms of Service",
    privacy: "Privacy Policy",
    docs: "Documentation",
    docsConcept: "Freeism and Points",
    docsUsage: "How to use",
    docsApi: "API",
    licenses: "Open source licenses",
  },
  errorCodes: {
    MALFORMED_REQUEST: "The request is malformed. Reload the page and try again.",
    IDEMPOTENCY_KEY_REQUIRED:
      "The request is missing required information. Reload the page and try again.",
    OAUTH_QUERY_INVALID:
      "This authorization request is invalid or has expired. Start again from the app you are connecting.",
    AUTHENTICATION_REQUIRED: "Sign in to continue.",
    INVALID_ACCESS_TOKEN: "Your credentials are invalid. Sign in again.",
    INSUFFICIENT_SCOPE: "This operation is not allowed.",
    ACCESS_TOKEN_CLIENT_MISMATCH:
      "The credentials do not belong to the app performing this operation.",
    PERMISSION_DENIED: "You do not have permission to perform this operation.",
    ACCOUNT_CLOSED: "This operation is not available for a closed account.",
    REQUEST_ORIGIN_REJECTED:
      "The request origin could not be verified. Reload the page and try again.",
    RESOURCE_NOT_FOUND: "The item was not found. It may have been deleted or made private.",
    METHOD_NOT_ALLOWED: "This operation is not supported.",
    VERSION_CONFLICT:
      "The content was updated by another operation. Load the latest content and try again.",
    CONFIRMATION_CHANGED: "The content changed after you confirmed it. Confirm it again.",
    EXCHANGE_DISABLED: "Exchanges are not allowed for this evaluation criterion.",
    EXCHANGE_RATE_UNAVAILABLE: "No exchange rate is available.",
    TRANSFER_DISABLED: "Transfers are not allowed for this evaluation criterion.",
    INSUFFICIENT_BALANCE: "The balance is insufficient.",
    AUTHORIZATION_UNAVAILABLE:
      "The authorization for this connection is unavailable. Check the connection.",
    EVALUATION_CRITERION_INACTIVE: "This evaluation criterion is inactive.",
    SUBSTITUTION_SOURCE_NOT_CONFIRMED:
      "The evaluation of the substitution source is not confirmed yet.",
    MONTHLY_EVALUATION_IN_PROGRESS:
      "The monthly evaluation is in progress. Wait a moment and try again.",
    IDEMPOTENCY_KEY_REUSED:
      "The same commit request was sent with different content. Start again from the confirmation.",
    ACCOUNT_CLOSE_LAST_ADMIN: "The last app admin cannot close the account.",
    EVALUATION_CRITERION_IN_USE: "This evaluation criterion is in use and cannot be deleted.",
    ADMIN_TARGET_UNAVAILABLE: "The specified user cannot be an admin.",
    ADMIN_LIMIT_REACHED: "The number of admins has reached the limit.",
    OAUTH_CLIENT_LIMIT_REACHED: "The number of OAuth clients has reached the limit.",
    POINT_PACKAGE_IN_USE: "This point package is in use and cannot be deleted.",
    POINT_PACKAGE_LIMIT_EXCEEDED: "The composition of the point package exceeds the limit.",
    ACCOUNTS_CONNECTION_NOT_FOUND: "The Accounts connection was not found.",
    ACCOUNTS_CONNECTION_ORIGIN_DUPLICATED:
      "An Accounts connection with this origin already exists.",
    ACCOUNTS_CONNECTION_NOT_PENDING: "This Accounts connection is not waiting for registration.",
    ACCOUNTS_CONNECTION_WITHDRAWN: "This Accounts connection has been withdrawn.",
    ACCOUNTS_CONNECTION_NOT_ACTIVE: "This Accounts connection is not available.",
    ACCOUNTS_LINK_NOT_FOUND: "The Accounts link was not found.",
    ACCOUNTS_DISCOVERY_INVALID:
      "The public metadata of the Accounts connection could not be verified.",
    ACCOUNTS_CLIENT_VERIFICATION_FAILED:
      "The client of the Accounts connection could not be verified.",
    REQUEST_BODY_TOO_LARGE: "The content to send is too large.",
    CONTENT_TYPE_UNSUPPORTED: "The format of the content to send is not supported.",
    VALIDATION_FAILED: "Check the entered values.",
    DATA_EXPORT_TOO_LARGE: "The data to export is too large.",
    RATE_LIMITED: "Too many operations.",
    INTERNAL_ERROR: "An error occurred on the server. Wait a moment and try again.",
    DEPENDENCY_UNAVAILABLE: "A connected service is unavailable. Wait a moment and try again.",
    ACCOUNTS_CLIENT_UNAUTHORIZED:
      "Authentication with the Accounts connection failed. Contact the admin.",
  },
  problem: {
    unknown: "An error occurred (status {status}). Wait a moment and try again.",
    network: "The connection failed. Check your connection and try again.",
    retryAfter: "Try again in {seconds} seconds.",
    requestId: "Request ID: {requestId}",
    rowAndField: "Row {row}, {field}",
    row: "Row {row}",
  },
  loadState: {
    loading: "Loading",
    reload: "Reload",
  },
  header: {
    skipToContent: "Skip to content",
    navigation: "Site navigation",
    home: "Freeism Points home",
    search: "Search",
    notifications: "Notifications",
    otherLanguage: "日本語",
    login: "Sign in",
    accountMenu: "Account menu",
  },
  footer: {
    navigation: "Site information",
  },
  login: {
    title: "Sign in",
    addAccountTitle: "Add account",
    continueWith: "Continue with {provider}",
    consent:
      "If this is your first time, signing up with this button means you agree to the Terms of Service and the Privacy Policy.",
    discardNotice: "Signing in discards any unsaved input and pending confirmations.",
    startFailed: "Could not start signing in. Wait a moment and try again.",
    required: "Sign in to use this page.",
  },
  accounts: {
    signedIn: "Signed-in accounts",
    current: "Current",
    userId: "User ID: {userId}",
    add: "Add account",
    limitReached: "You can add up to 10 accounts. Sign out of an account to add another.",
    list: "All accounts",
    signOutCurrent: "Sign out of this account",
    signOut: "Sign out",
    signOutAll: "Sign out of all accounts in this browser",
    expired:
      "This account's sign-in has expired or is no longer valid, so it was removed from the list. Sign in again.",
    failed: "The operation failed. Wait a moment and try again.",
    selectTitle: "Choose an account",
    selectDescription: "Choose the account to continue with.",
    continueAs: "Continue with this account",
    none: "No accounts are signed in.",
  },
  unsavedChanges: {
    title: "Discard your input?",
    description: "Unsaved input and pending confirmations will be discarded.",
    discard: "Discard and continue",
    cancel: "Go back",
  },
  home: {
    introTitle: "Freeism Points",
    intro:
      "Points records evaluations of contributions as points that you can distribute, exchange, and transfer. Search for evaluation criteria and packages, or sign in to manage your points.",
    search: "Search",
    docs: "Read the documentation",
    title: "Home",
    balances: "Balances",
    balancesEmpty: "You have no points yet.",
    inactive: "Inactive",
    notifications: "Notifications",
    notificationsDescription: "Check notifications about evaluations and administration changes.",
    notificationsLink: "View notifications",
    receipt: "Receiving evaluations",
    receiptDescription:
      "Connect Accounts to receive evaluations and distributions addressed to you. Add or check your connections.",
    receiptLink: "Open Accounts connections",
    managed: "Managed items",
    managedDescription: "Check the evaluation criteria and packages you manage.",
    managedLink: "Open managed items",
  },
  reopen: {
    title: "Reopen account",
    description:
      "This account is closed. Reopening keeps the same user ID and carries over the balances and evaluation totals below.",
    criterion: "Evaluation criterion",
    balance: "Balance",
    evaluationTotal: "Evaluation total",
    empty: "There are no points to carry over.",
    profileReset:
      "After reopening, your display name is a placeholder, the description is empty, your profile is private, and auto-distribution is off. Register your profile and settings again. Administrator memberships and connections and authorizations for external services are obtained again through the usual steps.",
    receiptAfterReopen:
      "Evaluations and distributions that arrived while the account was closed can be received after you reopen it and connect Accounts again.",
    confirm: "Reopen",
  },
  authError: {
    title: "Could not sign in",
    oauthClientTitle: "Could not authorize",
    denied: "Signing in was canceled at the provider. Sign in again to continue.",
    restart:
      "The sign-in process was interrupted. This happens when too much time passes or another tab was used. Start over.",
    communication: "Communication with the provider failed. Wait a moment and sign in again.",
    linkedToOtherUser: "This account is linked to another Points user.",
    oauthClient:
      "Authorization failed because of a problem with the connecting app's settings. Contact the app provider.",
    banned: "Sign-in for this account has been suspended. Contact the operator.",
    unknown: "Authentication failed. Sign in again.",
    code: "Error code: {code}",
    retry: "Sign in again",
  },
  oauthLogin: {
    title: "Sign in to continue connecting",
    description:
      "To continue connecting an external app, sign in to Points. After signing in, you will review what the app requests if needed.",
    reauthentication: "The app you are connecting asks you to sign in again.",
    resuming: "Continuing the connection.",
    startFailed:
      "Could not start signing in. If some time has passed, start again from the app you are connecting.",
    resumeFailed:
      "Could not continue the connection. If some time has passed, start again from the app you are connecting.",
    selectAccountTitle: "Choose an account to connect",
    selectAccountDescription: "Choose the Points account to connect with the external app.",
    otherAccount: "Sign in with another account",
  },
  oauthConsent: {
    title: "Connect an app",
    request: "“{name}” wants to use your Points account.",
    signedInAs: "Signed in as {name} (user ID: {userId})",
    appUri: "About this app",
    clientId: "Client ID: {clientId}",
    redirectOrigin: "After you allow or deny, you will return to {origin}.",
    scopesTitle: "What you allow this app to do",
    scopes: {
      openid: "Identify you as a Points user (your user ID is shared).",
      offline_access: "Keep refreshing the connection and using it while you are not using Points.",
      "points:read":
        "Read your points, history, notifications, settings, and more, including private information and information you can see as an admin.",
      "points:edit":
        "Make changes that do not use admin permissions: your profile and visibility, creating evaluation criteria and packages, official package and auto distribution settings, transfers, exchanges, and receipts, marking notifications as read or unread and deleting them, and restoring settings. This also includes debiting points to pay for won auctions.",
      "points:admin":
        "Make changes that use admin permissions: updating and deleting evaluation criteria and packages, exchange rates, adding and removing admins, direct evaluations, monthly evaluations, sending announcements, and managing Accounts connections.",
    },
    displayName: "Share your display name with this app, even if your profile is private.",
    revocable: "You can revoke this permission at any time in your settings.",
    approve: "Allow",
    deny: "Deny",
    decisionFailed:
      "Could not complete the connection. If some time has passed, start again from the app you are connecting.",
  },
  pendingPage: {
    description: "This page is under construction.",
  },
  pageTitles: {
    search: "Search",
    notifications: "Notifications",
    settings: "Settings",
    connections: "Accounts connections",
    managed: "Managed items",
  },
  welcome: {
    title: "Registration complete",
    description:
      "You can set up your profile and connect Accounts. You can keep using Points before finishing the setup.",
  },
} satisfies Messages;
