import data from "./brand.json" with { type: "json" };

export interface Brand {
  name: string;
  slug: string;
  tagline: string;
  description: string;
  domain: string;
  webUrl: string;
  supportEmail: string;
  email: { fromName: string; fromAddress: string };
  colors: {
    primary: string;
    primaryDark: string;
    owed: string;
    owe: string;
    settled: string;
    background: string;
    backgroundDark: string;
  };
  ios: { bundleId: string; appGroup: string; urlScheme: string };
  apple: { servicesId: string };
  android: { applicationId: string };
  repository: string;
  /** Store listing URLs; null until the app is live there. */
  stores: { appStore: string | null; googlePlay: string | null };
}

export const brand: Brand = data;

/** The default "From" header for outgoing email, e.g. `OpenSplit <hello@opensplit.io>`. */
export const emailFrom = `${brand.email.fromName} <${brand.email.fromAddress}>`;
