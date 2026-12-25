# Saving logins in the phone's password manager

SchoolVault's login fields are marked so the phone's password manager can save a login and
fill it in next time:

- **Android:** Google Password Manager, or whichever autofill service the phone uses
  (Settings → Passwords & accounts → Autofill service).
- **iPhone:** Apple Passwords (iCloud Keychain).

The marked fields are:

| Screen | Fields |
| --- | --- |
| School Vault account: sign in | email and password |
| School Vault account: create account | email and new password. iPhone can suggest a strong password of 8 or more characters. |
| School Vault account: new password after a reset | the account email (read-only) and the new password, so the saved login is updated |
| Saved portal login | matric/registration number (username) and portal password |
| AI key, ALOC key | kept out of password managers, so the phone never offers to save an API key as a password |

The props come from `src/utils/autofill.ts`:

| Field | Props |
| --- | --- |
| Email (sign in, create account, the email above a new password) | `autoComplete="email"`, `textContentType="emailAddress"`, `keyboardType="email-address"`, `autoCapitalize="none"`, `importantForAutofill="yes"` |
| Sign-in password | `autoComplete="password"` (in a web browser: `current-password`), `textContentType="password"`, `secureTextEntry`, `importantForAutofill="yes"` |
| New password (create account, after a reset) | `autoComplete="new-password"`, `textContentType="newPassword"`, `secureTextEntry`, `importantForAutofill="yes"`, and `passwordRules="minlength: 8;"` for iPhone's strong-password suggestion |
| Portal matric/registration number | `autoComplete="username"`, `textContentType="username"`, `importantForAutofill="yes"` |

`secureTextEntry` is set on the field itself: the eye button shows what was typed without
changing what the password manager sees.

The school portals opened in the in-app browser are web pages. On Android, the phone's
autofill service can save and fill logins on those pages for the portal's own website.

## When the phone offers to save

Both phones offer to save after the login form closes:

- signing in or creating an account (the account screen closes or moves on);
- saving a portal login (the form folds into the "Login saved" card).

The app keeps what was typed in the fields until then. A form that is emptied first gives the
password manager nothing to save. Android and iOS each decide whether to show the prompt.
For example, it doesn't appear if the login is already saved or the student turned
"Never for this app" on.

## In Expo Go

Logins saved while testing in Expo Go belong to **Expo Go**, not SchoolVault, because Expo Go
is the app running on the phone. On iPhone, the key button above the keyboard always lets
you pick any saved login by hand.

## iPhone: link the app to the website (for the standalone app)

To show suggestions above the keyboard, iPhone needs the app linked to its website by an
*associated domain*. The same link lets it offer strong passwords and save new logins.
`app.json` already lists the website:

```json
"ios": { "associatedDomains": ["webcredentials:www.examvault.com.ng", "webcredentials:examvault.com.ng"] }
```

EAS Build registers this with Apple when it builds the iOS app. The website must then host
one file, at each address it serves:

- `https://www.examvault.com.ng/.well-known/apple-app-site-association`
- `https://examvault.com.ng/.well-known/apple-app-site-association` (only if this address
  serves the site itself rather than redirecting to www)

Rules for the file:

- The file name has no extension (not `.json`).
- It must be served over HTTPS with a valid certificate and **no redirects**.

The file contains:

```json
{
  "webcredentials": {
    "apps": ["TEAM_ID.BUNDLE_ID"]
  }
}
```

Replace the two parts before uploading:

- `TEAM_ID`: your Apple Developer Team ID (developer.apple.com → Account → Membership details).
- `BUNDLE_ID`: the iOS bundle identifier you choose the first time you run
  `eas build -p ios`. EAS asks for it and saves it in `app.json` as `ios.bundleIdentifier`.

Apple's servers fetch the file within about a day of it going up, and phones check again
about once a week. Install the app again after uploading the file to test it straight
away.

## Android: nothing more needed

Google Password Manager saves the app's logins under the app itself, with no website setup.
Optionally, Digital Asset Links (`/.well-known/assetlinks.json` plus an `asset_statements`
entry in the app manifest) would share logins between the website and the app. This only
matters if the website has the same accounts. It isn't set up.
