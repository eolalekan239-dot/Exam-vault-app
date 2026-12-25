/**
 * Store builds: the app as it goes to the Google Play Store and the App Store. Set
 * EXPO_PUBLIC_STORE_BUILD=true in the EAS environment of a store build. Such a build shows no
 * prices, no Paystack checkout, no bulk-code checkout, no access-code redemption and no links to
 * pay elsewhere, and never calls the payment functions. Packages and passes a student already has
 * still work: they are on the account, and the server decides what each one opens.
 *
 * This only changes what the app shows. What a student may open is checked on the server for every
 * build, so a changed or unofficial app gains nothing by turning this off.
 */
export const STORE_BUILD = process.env.EXPO_PUBLIC_STORE_BUILD === 'true';

/** What a store build says where a price or a Pay button would be. */
export const STORE_BUILD_NOTE = "Packages can't be bought or redeemed in this version of SchoolVault. Packages already on your account work here.";
