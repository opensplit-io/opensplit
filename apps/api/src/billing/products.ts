import { brand } from '@opensplit/brand';

/** OpenSplit sells one thing: Pro, monthly. These are its ids on each store. */
export const PRO_PRODUCT = 'pro_monthly';
/** App Store Connect product id (an auto-renewable subscription). */
export const APPLE_PRO_PRODUCT = `${brand.ios.bundleId}.pro.monthly`;
/** Google Play subscription product id. */
export const PLAY_PRO_PRODUCT = 'pro_monthly';

export type EntitlementStatus = 'active' | 'grace' | 'expired' | 'revoked';
export type StoreEnvironment = 'sandbox' | 'production';

/** What one store says about one subscription, before it is tied to a user. */
export interface StoreState {
  status: EntitlementStatus;
  /** When Pro ends (ms). For "grace", the end of the grace period. */
  expiresAt: number | null;
  environment: StoreEnvironment;
}

export const DAY_MS = 24 * 60 * 60 * 1000;
