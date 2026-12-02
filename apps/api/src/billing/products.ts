import { brand } from '@opensplit/brand';

/**
 * OpenSplit sells one thing: a one-time pack of receipt credits. No
 * subscription. These are its ids on each store.
 */
export const PACK_CREDITS = 100;
/** The price shown before a store tells the app its own (local) price. */
export const PACK_PRICE_LABEL = '$20';
/** The same list price in US cents (admin totals; stores may charge a local price). */
export const PACK_PRICE_CENTS = 2000;
/** Free receipts for every new account, to try AI reading. */
export const WELCOME_CREDITS = 3;

/** App Store Connect product id (a consumable in-app purchase). */
export const APPLE_PACK_PRODUCT = `${brand.ios.bundleId}.receipts100`;
/** Google Play one-time (consumable) product id. */
export const PLAY_PACK_PRODUCT = 'receipts_100';

export type BillingSource = 'app_store' | 'play' | 'stripe';
export type StoreEnvironment = 'sandbox' | 'production';
