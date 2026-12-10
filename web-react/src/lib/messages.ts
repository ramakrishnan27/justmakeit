// The wording of what the forms tell the user. Plain functions, so the wording is tested without a browser,
// and nothing here reveals more than the API itself does.

import { ApiError } from '@/api/client';

export interface FieldProblem {
  field: string;
  message: string;
}

const offline = 'Could not reach the server. Check your connection and try again.';
const tooMany = 'Too many requests. Wait a minute, then try again.';

/** The first field message of a 400 response, if the API sent one. */
function firstFieldError(error: ApiError): string | null {
  if (error.status === 400 && error.errors) {
    const first = Object.values(error.errors).flat()[0];
    if (typeof first === 'string') {
      return first;
    }
  }
  return null;
}

/** Checks the sign-in form before anything is sent. @returns The first problem found, or null. */
export function validateSignIn(email: string, password: string): FieldProblem | null {
  if (typeof email !== 'string' || email.trim().length === 0) {
    return { field: 'email', message: 'Enter your email address.' };
  }
  if (!email.includes('@')) {
    return { field: 'email', message: 'Enter a valid email address.' };
  }
  if (typeof password !== 'string' || password.length === 0) {
    return { field: 'password', message: 'Enter your password.' };
  }
  return null;
}

/** What to tell the user when signing in failed. */
export function messageForSignInError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'account_deactivated') {
      return 'Your account has been deactivated. Ask your organization admin to activate it.';
    }
    if (error.code === 'organization_deactivated') {
      return 'Your organization has been deactivated. Contact the platform administrator.';
    }
    if (error.status === 401) {
      return 'Email or password is incorrect.';
    }
    if (error.status === 429) {
      return 'Too many attempts. Wait a minute, then try again.';
    }
    return firstFieldError(error) ?? 'Sign-in failed. Try again in a moment.';
  }
  return offline;
}

const googleErrors: Record<string, string> = {
  google_unavailable: 'Sign-in with Google is not available right now. Use your email and password.',
  google_invalid_request: 'Choose what kind of organization this is and enter its name, then try Google again.',
  google_denied: 'Google sign-in was cancelled.',
  google_failed: 'Google sign-in could not be completed. Try again.',
  google_state_invalid: 'That Google sign-in took too long, or was started somewhere else. Start again.',
  google_email_unverified: 'Google has not verified that email address, so it cannot be used here.',
  google_email_taken: 'That email address already has an account. Sign in with your email and password instead.',
  google_no_account: 'There is no account for that Google address yet. Create one first.',
  google_no_organization: 'That account does not belong to an organization yet.',
  google_account_deactivated: 'Your account has been deactivated. Ask your organization admin to activate it.',
  google_organization_deactivated: 'Your organization has been deactivated. Contact the platform administrator.',
};

/** What to tell the person when Google sent them back with an error code. Null when there is no error to show. */
export function messageForGoogleError(code: string | null | undefined): string | null {
  if (typeof code !== 'string' || code.length === 0) {
    return null;
  }
  return Object.hasOwn(googleErrors, code) ? (googleErrors[code] ?? null) : 'Google sign-in did not work. Try again.';
}

export const minPasswordLength = 10;

export interface RegistrationForm {
  businessModel: string;
  organizationName: string;
  /** `email` or `google`: Google supplies the name, the email and the sign-in itself, so only the organization is needed there. */
  method: string;
  fullName: string;
  email: string;
  password: string;
}

/** Checks the sign-up form before anything is sent. @returns The first problem found, or null. */
export function validateRegistration({ businessModel, organizationName, method, fullName, email, password }: RegistrationForm): FieldProblem | null {
  if (typeof businessModel !== 'string' || businessModel.length === 0) {
    return { field: 'businessModel', message: 'Choose what kind of organization this is.' };
  }
  if (typeof organizationName !== 'string' || organizationName.trim().length === 0) {
    return { field: 'organizationName', message: 'Enter the name of your organization.' };
  }
  if (organizationName.trim().length > 200) {
    return { field: 'organizationName', message: 'The organization name must be at most 200 characters.' };
  }
  if (method !== 'email' && method !== 'google') {
    return { field: 'method', message: 'Choose how you want to sign up.' };
  }
  if (method === 'google') {
    return null;
  }

  if (typeof fullName === 'string' && fullName.trim().length > 200) {
    return { field: 'fullName', message: 'Your name must be at most 200 characters.' };
  }
  const signIn = validateSignIn(email, 'x');
  if (signIn) {
    return signIn;
  }
  if (typeof password !== 'string' || password.length < minPasswordLength) {
    return { field: 'password', message: `Choose a password of at least ${minPasswordLength} characters.` };
  }
  if (password.length > 128) {
    return { field: 'password', message: 'The password must be at most 128 characters.' };
  }
  return null;
}

/** What to tell the person when creating the account failed. */
export function messageForRegisterError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 409) {
      return 'That email address already has an account. Sign in instead.';
    }
    if (error.status === 429) {
      return 'Too many attempts. Wait a minute, then try again.';
    }
    return firstFieldError(error) ?? 'The account could not be created. Try again in a moment.';
  }
  return offline;
}

/** What to show when something the Site admin asked for could not be loaded: the dashboard, or a list on the Users page. */
export function messageForSiteLoadError(error: unknown, subject = 'The dashboard'): string {
  if (error instanceof ApiError) {
    if (error.status === 429) {
      return tooMany;
    }
    if (error.status === 403) {
      return 'This account is no longer a site admin.';
    }
    return `${subject} could not be loaded.`;
  }
  return offline;
}

/** What to show when the workspaces could not be loaded. */
export function messageForWorkspacesLoadError(error: unknown, word = 'workspace'): string {
  if (error instanceof ApiError) {
    return error.status === 429 ? tooMany : `Your ${word}s could not be loaded.`;
  }
  return offline;
}

/** What to show when the platforms could not be loaded. */
export function messageForPlatformsLoadError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 429) {
      return tooMany;
    }
    if (error.status === 403) {
      return 'Your role cannot see the platforms.';
    }
    return 'The platforms could not be loaded.';
  }
  return offline;
}

/** What to show when the email hosting settings of a product or client could not be loaded. */
export function messageForEmailHostingLoadError(error: unknown, word = 'workspace'): string {
  if (error instanceof ApiError) {
    if (error.status === 403) {
      return 'Your role cannot manage email hosting.';
    }
    if (error.code === 'workspace_not_found') {
      return `That ${word} was not found.`;
    }
    return error.status === 429 ? tooMany : 'The email hosting settings could not be loaded.';
  }
  return offline;
}

/** What to tell the person when saving or deleting an email hosting configuration failed. */
export function messageForEmailHostingError(error: unknown, action: 'save' | 'delete' = 'save'): string {
  if (error instanceof ApiError) {
    if (error.status === 403) {
      return 'Your role cannot manage email hosting.';
    }
    if (error.code === 'platform_not_enabled') {
      return 'Email is not enabled for your organization. Ask the platform administrator.';
    }
    if (error.code === 'encryption_not_configured') {
      return 'Passwords cannot be saved yet: the server is not set up for it. Ask the platform administrator.';
    }
    if (error.code === 'email_host_exists') {
      return 'There is already a configuration with that name.';
    }
    if (error.code === 'email_host_not_found') {
      return 'This configuration no longer exists. Close this and reload the page.';
    }
    if (error.status === 429) {
      return tooMany;
    }
    const field = firstFieldError(error);
    if (field) {
      return field;
    }
  }
  return action === 'delete'
    ? 'The configuration could not be deleted. Try again in a moment.'
    : 'The configuration could not be saved. Try again in a moment.';
}

/** What to tell the person when a picture could not be added to an email. */
export function messageForEmailImageError(error: unknown): string {
  if (error instanceof ApiError) {
    const field = firstFieldError(error);
    if (field) {
      return field;
    }
    if (error.status === 403) {
      return 'Your role cannot add pictures to emails.';
    }
    if (error.code === 'platform_not_enabled') {
      return 'Email is not enabled for your organization. Ask the platform administrator.';
    }
    if (error.code === 'workspace_not_found') {
      return 'That product or client no longer exists. Reload the page.';
    }
    if (error.status === 413) {
      return 'A picture can be at most 1 MB. Make it smaller and try again.';
    }
    if (error.status === 429) {
      return tooMany;
    }
  }
  return 'The picture could not be added. Check your connection and try again.';
}

const testFailures: Record<string, string> = {
  host_not_found: 'The server name could not be found. Check the SMTP server.',
  host_not_allowed: 'That server is on this machine or a private network, so it cannot be used.',
  connection_failed: 'Could not connect to the server. Check the server name and the port.',
  timeout: 'The server did not answer in time. Check the port and the encryption: SSL/TLS usually uses 465, STARTTLS 587.',
  tls_failed:
    'A secure connection could not be made. Check the encryption and the port: SSL/TLS usually uses 465, STARTTLS 587. The certificate must match the server name.',
  tls_not_offered: 'The server does not offer STARTTLS on this port. Try SSL/TLS, usually on port 465.',
  authentication_failed: 'The server did not accept the user name and password. Edit the configuration and check them.',
  sender_rejected: 'The server does not allow this sender email. Use the address of the mailbox you sign in with.',
  recipient_rejected: 'The server did not accept that recipient address.',
  rejected: 'The server refused the message.',
};

/** What a failed test means, from the code the server answered with. */
export function messageForTestFailure(failure: string | null): string {
  return (failure && Object.hasOwn(testFailures, failure) ? testFailures[failure] : undefined) ?? 'The test email was not sent.';
}

/** What to tell the person when the test itself could not be run. */
export function messageForTestEmailError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 403) {
      return 'Your role cannot manage email hosting.';
    }
    if (error.code === 'platform_not_enabled') {
      return 'Email is not enabled for your organization. Ask the platform administrator.';
    }
    if (error.code === 'encryption_not_configured') {
      return 'The server is not set up to read saved passwords. Ask the platform administrator.';
    }
    if (error.code === 'password_unreadable') {
      return 'The saved password cannot be read. Edit the configuration and enter it again.';
    }
    if (error.code === 'email_host_not_found') {
      return 'This configuration no longer exists. Close this and reload the page.';
    }
    if (error.code === 'too_many_test_emails') {
      return 'Too many test emails. Wait a minute, then try again.';
    }
    if (error.status === 429) {
      return tooMany;
    }
    return firstFieldError(error) ?? 'The test could not be run. Try again in a moment.';
  }
  return offline;
}

/** What to tell an organization admin when adding a workspace failed. */
export function messageForWorkspaceError(error: unknown, word = 'workspace'): string {
  if (error instanceof ApiError) {
    if (error.status === 403) {
      return `Your role cannot add ${word}s.`;
    }
    if (error.status === 409) {
      return 'This kind of organization has one workspace.';
    }
    if (error.status === 429) {
      return tooMany;
    }
    const field = firstFieldError(error);
    if (field) {
      return field;
    }
  }
  return `The ${word} could not be added. Try again in a moment.`;
}

/** What to show when deleting a workspace, or checking what it would touch, failed. */
export function messageForDeleteWorkspaceError(error: unknown, word = 'workspace'): string {
  if (error instanceof ApiError) {
    if (error.status === 403) {
      return `Your role cannot delete ${word}s.`;
    }
    // Only the server's own answer says that: a 404 without it can be a server that does not have this route.
    if (error.code === 'workspace_not_found') {
      return `This ${word} was already deleted.`;
    }
    if (error.code === 'last_workspace') {
      return `You need at least one ${word}, so the last one cannot be deleted.`;
    }
    if (error.code === 'workspace_publishing') {
      return 'A post is being published right now. Try again in a few minutes.';
    }
    if (error.status === 429) {
      return tooMany;
    }
    return `The ${word} could not be deleted. Try again in a moment.`;
  }
  return offline;
}

/** What to show when restoring a deleted workspace failed. */
export function messageForRestoreWorkspaceError(error: unknown, word = 'workspace'): string {
  if (error instanceof ApiError) {
    if (error.status === 403) {
      return `Your role cannot restore ${word}s.`;
    }
    if (error.code === 'workspace_not_found') {
      return `This ${word} was already restored.`;
    }
    if (error.status === 429) {
      return tooMany;
    }
    return `The ${word} could not be restored. Try again in a moment.`;
  }
  return offline;
}

/** What to show when the deleted workspaces could not be loaded. */
export function messageForDeletedWorkspacesLoadError(error: unknown, word = 'workspace'): string {
  if (error instanceof ApiError) {
    return error.status === 429 ? tooMany : `Your deleted ${word}s could not be loaded.`;
  }
  return offline;
}

/** What to show when the team could not be loaded. */
export function messageForTeamLoadError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 403) {
      return 'Your role cannot manage the team.';
    }
    return error.status === 429 ? tooMany : 'The team could not be loaded.';
  }
  return offline;
}

/** Checks the invite form before anything is sent. @returns The first problem found, or null. */
export function validateInvite(fullName: string, email: string, role: string): FieldProblem | null {
  if (fullName.trim().length === 0) {
    return { field: 'fullName', message: "Enter the new employee's name." };
  }
  if (fullName.trim().length > 200) {
    return { field: 'fullName', message: 'The name must be at most 200 characters.' };
  }
  const problem = validateSignIn(email, 'x');
  if (problem) {
    return problem;
  }
  if (email.trim().length > 254) {
    return { field: 'email', message: 'The email address must be at most 254 characters.' };
  }
  if (role.length === 0) {
    return { field: 'role', message: 'Choose a role for the new employee.' };
  }
  return null;
}

/** What to tell an organization admin when an invitation could not be made. */
export function messageForInviteError(error: unknown): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'email_taken':
        return 'That email address already has an account, so it cannot be invited.';
      case 'invitation_exists':
        return 'An invitation for that address is already waiting. Cancel it first to make another.';
      case 'team_not_available':
        return 'An individual creator works alone and cannot invite people.';
      default:
        break;
    }
    if (error.status === 403) {
      return 'Your role cannot manage the team.';
    }
    if (error.status === 429) {
      return tooMany;
    }
    const field = firstFieldError(error);
    if (field) {
      return field;
    }
  }
  return error instanceof ApiError ? 'The invitation could not be made. Try again in a moment.' : offline;
}

/** What to tell an organization admin when changing a role, removing a person or cancelling an invitation failed. */
export function messageForTeamActionError(error: unknown): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'last_organization_admin':
        return 'An organization needs at least one active organization admin.';
      case 'email_taken':
        return 'That email address now has an account, so this invitation cannot be activated. Delete the invitation.';
      case 'cannot_change_self':
        return 'You cannot change or remove yourself.';
      case 'member_not_found':
        return 'That person is no longer in the organization. The list was refreshed.';
      case 'invitation_not_found':
        return 'That invitation is not waiting any more. The list was refreshed.';
      case 'role_not_allowed':
        return 'That role is not available in this kind of organization.';
      default:
        break;
    }
    if (error.status === 403) {
      return 'Your role cannot manage the team.';
    }
    if (error.status === 429) {
      return tooMany;
    }
    const field = firstFieldError(error);
    if (field) {
      return field;
    }
  }
  return error instanceof ApiError ? 'That did not work. Try again in a moment.' : offline;
}

/** Checks the default password an admin types to activate an invited person. @returns The first problem found, or null. */
export function validateDefaultPassword(password: string): FieldProblem | null {
  if (password.length < minPasswordLength) {
    return { field: 'password', message: `Choose a password of at least ${minPasswordLength} characters.` };
  }
  if (password.length > 128) {
    return { field: 'password', message: 'The password must be at most 128 characters.' };
  }
  return null;
}

/** Checks the change-password form before anything is sent. @returns The first problem found, or null. */
export function validateChangePassword({ current, next, confirm }: { current: string; next: string; confirm: string }): FieldProblem | null {
  if (current.length === 0) {
    return { field: 'currentPassword', message: 'Enter your current password.' };
  }
  if (next.length < minPasswordLength) {
    return { field: 'newPassword', message: `Choose a password of at least ${minPasswordLength} characters.` };
  }
  if (next.length > 128) {
    return { field: 'newPassword', message: 'The password must be at most 128 characters.' };
  }
  if (next === current) {
    return { field: 'newPassword', message: 'Choose a password you are not using now.' };
  }
  if (confirm !== next) {
    return { field: 'confirmPassword', message: 'The two new passwords do not match.' };
  }
  return null;
}

/**
 * What to tell the person when changing the password failed, and which field it is about (empty when it is about none).
 * A wrong current password arrives as a field error of the current password, never as a 401.
 */
export function problemForChangePasswordError(error: unknown): FieldProblem {
  if (!(error instanceof ApiError)) {
    return { field: '', message: offline };
  }
  if (error.status === 400 && error.errors) {
    for (const [field, messages] of Object.entries(error.errors)) {
      if (typeof messages[0] === 'string') {
        return { field, message: messages[0] };
      }
    }
  }
  if (error.code === 'no_password') {
    return { field: '', message: 'This account signs in with Google and has no password to change.' };
  }
  if (error.code === 'password_changed') {
    return { field: '', message: 'Your password was changed somewhere else a moment ago. Try again.' };
  }
  if (error.status === 429) {
    return { field: '', message: tooMany };
  }
  return { field: '', message: 'The password could not be changed. Try again in a moment.' };
}

/** What to show on the invitation page when the link could not be read. */
export function messageForInvitationPreviewError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 404) {
      return 'This invitation is no longer valid. It may have expired, been used or been cancelled. Ask your organization admin for a new link.';
    }
    return error.status === 429 ? tooMany : 'The invitation could not be checked. Try again in a moment.';
  }
  return offline;
}

/** Checks the accept form before anything is sent. @returns The first problem found, or null. */
export function validateAcceptance(fullName: string, password: string): FieldProblem | null {
  if (fullName.trim().length === 0) {
    return { field: 'fullName', message: 'Enter your name.' };
  }
  if (fullName.trim().length > 200) {
    return { field: 'fullName', message: 'Your name must be at most 200 characters.' };
  }
  if (password.length < minPasswordLength) {
    return { field: 'password', message: `Choose a password of at least ${minPasswordLength} characters.` };
  }
  if (password.length > 128) {
    return { field: 'password', message: 'The password must be at most 128 characters.' };
  }
  return null;
}

/** What to tell the person when accepting an invitation failed. */
export function messageForAcceptError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 404) {
      return messageForInvitationPreviewError(error);
    }
    if (error.status === 409) {
      return 'That email address already has an account. Sign in instead.';
    }
    if (error.status === 429) {
      return 'Too many attempts. Wait a minute, then try again.';
    }
    return firstFieldError(error) ?? 'The invitation could not be accepted. Try again in a moment.';
  }
  return offline;
}

/** What to show when the list of content, or one post, could not be loaded. */
export function messageForContentLoadError(error: unknown, subject = 'The content'): string {
  if (error instanceof ApiError) {
    if (error.status === 429) {
      return tooMany;
    }
    if (error.status === 403) {
      return 'Your role cannot see content.';
    }
    if (error.status === 404) {
      return 'That post was not found. It may have been deleted.';
    }
    return `${subject} could not be loaded.`;
  }
  return offline;
}

const contentCodes: Record<string, string> = {
  content_changed: 'This post was changed after you opened it. Reload it to see the latest version.',
  post_publishing: 'This post is being published, so it cannot be changed now.',
  post_not_editable: 'A post that has been published or is being published cannot be edited. Duplicate it to make changes.',
  post_not_deletable: 'A published post cannot be deleted. Archive it instead.',
  post_not_found: 'That post was not found. It may have been deleted.',
  invalid_transition: 'This post changed while you were working on it. Reload it and try again.',
  platform_not_enabled: 'One of the platforms is not enabled for your organization.',
  campaign_not_available: 'Campaigns are not available yet.',
  workspace_not_found: 'That workspace was not found.',
  template_exists: 'There is already a template with that name.',
  template_not_found: 'That template was not found. It may have been deleted.',
  tag_exists: 'There is already a tag with that name.',
  media_not_available: 'The Media Library is not available.',
  media_asset_not_found: 'A file you chose is no longer in the Media Library. Take it off the post and choose again.',
  media_workspace_mismatch: 'Files must come from the same workspace as the post.',
  media_type_not_allowed: 'Only images and videos can be added to a post.',
};

/** What to tell a person when saving, scheduling or changing a post failed. Names the problem; never shows more than the API did. */
export function messageForContentError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code !== null && Object.hasOwn(contentCodes, error.code)) {
      return contentCodes[error.code] ?? 'The request failed.';
    }
    if (error.status === 429) {
      return tooMany;
    }
    if (error.status === 403) {
      return 'Your role is not allowed to do that.';
    }
    return firstFieldError(error) ?? 'That did not work. Try again in a moment.';
  }
  return offline;
}

/** The problems of a 400 answer, field by field, for showing next to the fields. Empty for any other error. */
export function contentFieldProblems(error: unknown): Record<string, string[]> {
  return error instanceof ApiError && error.status === 400 && error.errors ? error.errors : {};
}

const emailTemplateCodes: Record<string, string> = {
  email_template_not_found: 'That email template was not found. It may have been deleted.',
  email_template_exists: 'There is already a template with that name.',
  email_template_changed: 'This template was changed after you opened it. Reload it to see the latest version.',
  platform_not_enabled: 'Email is not enabled for your organization. Ask the platform administrator.',
  workspace_not_found: 'That product or client was not found.',
};

/** What to tell a person when saving, copying or deleting an email template failed. */
export function messageForEmailTemplateError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code !== null && Object.hasOwn(emailTemplateCodes, error.code)) {
      return emailTemplateCodes[error.code] ?? 'The request failed.';
    }
    if (error.status === 429) {
      return tooMany;
    }
    if (error.status === 403) {
      return 'Your role is not allowed to do that.';
    }
    return firstFieldError(error) ?? 'That did not work. Try again in a moment.';
  }
  return offline;
}

/** What to show when email templates could not be loaded. */
export function messageForEmailTemplateLoadError(error: unknown, subject = 'The email templates'): string {
  if (error instanceof ApiError) {
    if (error.status === 429) {
      return tooMany;
    }
    if (error.status === 403) {
      return 'Your role cannot see email templates.';
    }
    if (error.status === 404) {
      return error.code === 'workspace_not_found' ? 'That product or client was not found.' : 'That email template was not found. It may have been deleted.';
    }
    return `${subject} could not be loaded.`;
  }
  return offline;
}

const emailLibraryCodes: Record<string, string> = {
  library_template_not_found: 'That design is no longer available. Reload the list.',
  library_template_exists: 'There is already a design with that name.',
  library_template_changed: 'This design was changed after you opened it. Reload it to see the latest version.',
  library_picture_missing: 'This design needs a picture that is not available. Ask the platform administrator.',
  platform_not_enabled: 'Email is not enabled for your organization. Ask the platform administrator.',
  workspace_not_found: 'That product or client was not found.',
  not_site_admin: 'Only the platform administrator can change the designs.',
};

/** What to tell a person when using, saving, publishing or deleting a library design failed. */
export function messageForEmailLibraryError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code !== null && Object.hasOwn(emailLibraryCodes, error.code)) {
      return emailLibraryCodes[error.code] ?? 'The request failed.';
    }
    if (error.status === 429) {
      return tooMany;
    }
    if (error.status === 403) {
      return 'Your role is not allowed to do that.';
    }
    return firstFieldError(error) ?? 'That did not work. Try again in a moment.';
  }
  return offline;
}

/** What to show when the library of designs, or one design, could not be loaded. */
export function messageForEmailLibraryLoadError(error: unknown, subject = 'The designs'): string {
  if (error instanceof ApiError) {
    if (error.status === 429) {
      return tooMany;
    }
    if (error.status === 403) {
      return 'Your role cannot use the email designs.';
    }
    if (error.status === 404) {
      return 'That design was not found. It may have been deleted.';
    }
    return `${subject} could not be loaded.`;
  }
  return offline;
}

/** What to show when the Media Library, or a part of it (the folders, the settings), could not be loaded. */
export function messageForMediaLoadError(error: unknown, subject = 'The media'): string {
  if (error instanceof ApiError) {
    if (error.status === 429) {
      return tooMany;
    }
    if (error.status === 403) {
      return 'Your role cannot see the Media Library.';
    }
    return `${subject} could not be loaded.`;
  }
  return offline;
}

const mediaCodes: Record<string, string> = {
  folder_exists: 'There is already a folder with that name.',
  folder_not_found: 'That folder was not found. It may have been deleted.',
  asset_not_found: 'That file was not found. It may have been deleted.',
  asset_file_missing: 'The file itself is missing from storage.',
  asset_in_use: 'This file is used by content, so it cannot be deleted. Remove it from there first.',
  workspace_not_found: 'That workspace was not found.',
  workspace_mismatch: 'Files can only be put in a folder of their own workspace.',
};

/** What to tell a person when an upload, a move, a copy, a delete or a new folder failed. Names the problem; never shows more than the API did. */
export function messageForMediaError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code !== null && Object.hasOwn(mediaCodes, error.code)) {
      return mediaCodes[error.code] ?? 'The request failed.';
    }
    if (error.status === 429) {
      return tooMany;
    }
    if (error.status === 403) {
      return 'Your role is not allowed to do that.';
    }
    if (error.status === 413) {
      return 'This file is larger than the server accepts.';
    }
    return firstFieldError(error) ?? 'That did not work. Try again in a moment.';
  }
  return offline;
}

/** The problems of a 400 answer, field by field, for showing next to the fields. Empty for any other error. */
export function mediaFieldProblems(error: unknown): Record<string, string[]> {
  return error instanceof ApiError && error.status === 400 && error.errors ? error.errors : {};
}

const campaignCodes: Record<string, string> = {
  campaign_not_found: 'That campaign was not found. It may have been deleted.',
  campaign_changed: 'This campaign was changed after you opened it. Reload it to see the latest version.',
  campaign_not_editable: 'A campaign that is being sent or was sent cannot be changed. Duplicate it to send another.',
  campaign_workspace_locked: 'Take the campaign back to draft to move it to another product or client.',
  campaign_not_deletable: 'Only a draft can be deleted. Take the campaign back to draft first.',
  campaign_not_scheduled: 'This campaign is not scheduled any more.',
  sending_not_configured: 'The server is not set up to send campaigns yet. Ask the platform administrator.',
  no_email_hosting: 'Add an email hosting configuration for this product or client first, under Platform, Email.',
  campaigns_not_available: 'Campaigns are for companies and marketing agencies.',
  channel_not_available: 'Only email campaigns can be written so far.',
  no_recipients: 'The audience has nobody to send to. Upload contacts or widen the audience.',
  platform_not_enabled: 'Email is not enabled for your organization. Ask the platform administrator.',
  workspace_not_found: 'That product or client was not found.',
  contact_not_found: 'That contact was not found. It may have been deleted.',
  contact_exists: 'There is already a contact with that email address here.',
  contact_changed: 'This contact was changed after you opened it. Close this and open it again to see the latest version.',
  csv_empty: 'The file has no customers. It needs a heading row and at least one row below it.',
  csv_malformed: 'The file could not be read as CSV. In Excel, use Save As and pick “CSV UTF-8”.',
  csv_too_many_rows: 'The file has more than 20,000 rows. Split it and upload the parts.',
};

/** What to tell a person when a change to a campaign or a contact list failed. */
export function messageForCampaignError(error: unknown): string {
  if (error instanceof ApiError) {
    // This one names the missing columns, so the server's own words are the useful ones.
    if (error.code === 'csv_missing_columns') {
      return error.message;
    }
    if (error.code !== null && Object.hasOwn(campaignCodes, error.code)) {
      return campaignCodes[error.code] ?? 'The request failed.';
    }
    if (error.status === 429) {
      return tooMany;
    }
    if (error.status === 403) {
      return 'Your role is not allowed to do that.';
    }
    return firstFieldError(error) ?? 'That did not work. Try again in a moment.';
  }
  return 'The server could not be reached. Check your connection and try again.';
}

/** What to tell a person when campaigns or contacts could not be read. */
export function messageForCampaignLoadError(error: unknown, subject = 'The campaigns'): string {
  if (error instanceof ApiError) {
    if (error.code !== null && Object.hasOwn(campaignCodes, error.code)) {
      return campaignCodes[error.code] ?? `${subject} could not be loaded.`;
    }
    if (error.status === 429) {
      return tooMany;
    }
    if (error.status === 403) {
      return 'Your role cannot see this.';
    }
  }
  return `${subject} could not be loaded.`;
}
