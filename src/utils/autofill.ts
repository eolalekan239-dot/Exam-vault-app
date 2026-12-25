import { Platform, type TextInputProps } from 'react-native';

/**
 * Autofill hints for login forms, so the phone's password manager (Google Password Manager
 * or another autofill service on Android, Apple Passwords / iCloud Keychain on iPhone)
 * offers to save a login and fills it in next time.
 *
 * React Native turns `autoComplete` into Android autofill hints; iOS reads `textContentType`,
 * set here too so each field says the same thing to both phones.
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
  'autoComplete' | 'textContentType' | 'importantForAutofill' | 'passwordRules' | 'autoCapitalize' | 'autoCorrect' | 'spellCheck' | 'keyboardType'
>;

const plain: Autofill = { autoCapitalize: 'none', autoCorrect: false, spellCheck: false };

/**
 * The email on the School Vault sign-in and create-account forms, and the read-only email
 * above a new password: the login the password manager saves and fills.
 */
export const AUTOFILL_EMAIL: Autofill = {
  ...plain,
  autoComplete: 'email',
  textContentType: 'emailAddress',
  keyboardType: 'email-address',
  importantForAutofill: 'yes',
};

/** A matric number or username on a sign-in form (saved school portal logins). */
export const AUTOFILL_USERNAME: Autofill = { ...plain, autoComplete: 'username', textContentType: 'username', importantForAutofill: 'yes' };

/**
 * The password on a sign-in form. Use with `secureTextEntry`. Android and iPhone read
 * `password`; in a web browser the same field needs the HTML value `current-password`.
 */
export const AUTOFILL_PASSWORD: Autofill = {
  ...plain,
  autoComplete: Platform.OS === 'web' ? 'current-password' : 'password',
  textContentType: 'password',
  importantForAutofill: 'yes',
};

/**
 * A password being created or changed. Use with `secureTextEntry`. On iPhone the keyboard
 * can suggest a strong password that meets `minLength`, and the password manager saves it
 * for the account.
 */
export function newPasswordAutofill(minLength: number): Autofill {
  return {
    ...plain,
    autoComplete: 'new-password',
    textContentType: 'newPassword',
    passwordRules: `minlength: ${minLength};`,
    importantForAutofill: 'yes',
  };
}

/** A secret that isn't a login, like an API key: kept out of password managers. */
export const AUTOFILL_OFF: Autofill = { ...plain, autoComplete: 'off', textContentType: 'none', importantForAutofill: 'no' };
