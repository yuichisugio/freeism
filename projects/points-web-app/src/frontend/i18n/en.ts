import type { Messages } from "./messages";

/**
 * 英語の辞書。
 * @see ./messages.ts
 */
export const en = {
  format: {
    approximately: "≈",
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
} satisfies Messages;
