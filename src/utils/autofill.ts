import { Platform, type TextInputProps } from 'react-native';

/**
 * Autofill hints for login forms, so the phone's password manager (Google Password Manager
 * or another autofill service on Android, Apple Passwords / iCloud Keychain on iPhone)
 * offers to save a login and fills it in next time.
 *
 * React Native turns `autoComplete` into Android autofill hints and, on iOS, into the text
 * content type, so one value covers both phones.
 *
 * - Android shows its "Save password?" prompt when the login fields leave the screen after
 *   the student submits them. Leave the typed values in the fields until then: a field
 *   cleared first gives the password manager nothing to save.
 * - On iPhone, offering to save and suggesting the account above the keyboard work fully
 *   once the app has an associated domain (`webcredentials:` in app.json and the
 *   apple-app-site-association file on the website; see docs/PASSWORD_AUTOFILL.md). Without
 *   it, the key button above the keyboard still lets the student pick any saved login.
 */
type Autofill = Pick<
  TextInputProps,
  'autoComplete' | 'textContentType' | 'importantForAutofill' | 'passwordRules' | 'autoCapitalize' | 'autoCorrect' | 'spellCheck'
>;

const plain: Autofill = { autoCapitalize: 'none', autoCorrect: false, spellCheck: false };

/** The email, matric number or username on a sign-in form. */
export const AUTOFILL_USERNAME: Autofill = { ...plain, autoComplete: 'username', importantForAutofill: 'yes' };

/**
 * The email on a create-account form. Android has a hint for a new username; iPhone uses
 * the plain username type, paired with the new password.
 */
export const AUTOFILL_NEW_USERNAME: Autofill = {
  ...plain,
  autoComplete: Platform.OS === 'android' ? 'username-new' : 'username',
  importantForAutofill: 'yes',
};

/** The password on a sign-in form. */
export const AUTOFILL_PASSWORD: Autofill = { ...plain, autoComplete: 'current-password', importantForAutofill: 'yes' };

/**
 * A password being created or changed. On iPhone the keyboard can suggest a strong
 * password that meets `minLength`, and the password manager saves it for the account.
 */
export function newPasswordAutofill(minLength: number): Autofill {
  return { ...plain, autoComplete: 'new-password', passwordRules: `minlength: ${minLength};`, importantForAutofill: 'yes' };
}

/** A secret that isn't a login, like an API key: kept out of password managers. */
export const AUTOFILL_OFF: Autofill = { ...plain, autoComplete: 'off', textContentType: 'none', importantForAutofill: 'no' };
