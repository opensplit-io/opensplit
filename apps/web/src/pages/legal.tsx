import { brand } from '@opensplit/brand';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';

/**
 * Terms and Privacy. Public pages (no sign-in), because the App Store,
 * Google Play, Google sign-in and Stripe all link to them.
 *
 * Plain language on purpose. Review before launch: this is not legal advice.
 */

const UPDATED = '2026-11-30';

function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-white px-4 py-10 dark:bg-zinc-950">
      <article className="mx-auto max-w-2xl space-y-5 text-[15px] leading-relaxed text-zinc-700 dark:text-zinc-300 [&_h2]:mt-8 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-zinc-900 dark:[&_h2]:text-zinc-100 [&_li]:ml-5 [&_li]:list-disc">
        <Link to="/" className="text-sm font-medium text-brand-700 hover:underline dark:text-brand-200">
          ← {brand.name}
        </Link>
        <h1 className="text-3xl font-bold text-zinc-900 dark:text-zinc-100">{title}</h1>
        <p className="text-sm text-zinc-500">Last updated {UPDATED}</p>
        {children}
        <p className="pt-6 text-sm text-zinc-500">
          Questions: <a className="underline" href={`mailto:${brand.supportEmail}`}>{brand.supportEmail}</a>
        </p>
      </article>
    </div>
  );
}

export function TermsPage() {
  return (
    <LegalPage title="Terms of use">
      <p>
        {brand.name} helps you keep track of shared costs with friends. It is free and open source ({' '}
        <a className="underline" href={brand.repository}>source code</a>, MIT license). By using {brand.domain} or the {brand.name} apps you agree to these terms.
      </p>
      <h2>What {brand.name} does, and what it does not</h2>
      <ul>
        <li>It records who paid what and works out who owes whom. It never moves money. When you settle up, you pay in your own bank or payment app.</li>
        <li>The numbers come from what you and your friends enter. Check them before you pay anyone.</li>
        <li>AI receipt reading can make mistakes. Check the items before you save a receipt.</li>
      </ul>
      <h2>Your account</h2>
      <ul>
        <li>You sign in with Apple, Google or a passkey. Keep your devices and accounts safe; anyone who can use them can use your {brand.name} account.</li>
        <li>Do not use {brand.name} for anything illegal, to harass people, or to send spam invitations.</li>
        <li>You can delete your account at any time in Settings. Settle your balances first.</li>
      </ul>
      <h2>Receipt credits</h2>
      <ul>
        <li>Everything is free except AI receipt reading, which uses receipt credits, your own AI key, or a server that offers it. Typing receipt items is always free.</li>
        <li>Every account gets 3 free credits. After that, credits come in a one-time pack of 100 for $20 (or the local price your app store shows). There is no subscription and nothing renews.</li>
        <li>One credit reads one receipt. Reading the same receipt again, and assigning its items by typing who had what, are free. A credit is used only when the reading works.</li>
        <li>Credits do not expire while your account exists. They cannot be exchanged for money or moved to another account, and they go away if you delete your account.</li>
        <li>You can share your credits with a group. It is off until you turn it on, and you can turn it off at any time.</li>
        <li>Refunds for App Store and Google Play purchases are handled by Apple and Google under their rules. For web purchases, write to us. A refunded pack’s credits are removed.</li>
      </ul>
      <h2>The service</h2>
      <ul>
        <li>We try to keep {brand.name} running and your data safe, but it is provided “as is”, without warranties. We are not liable for losses from using it, as far as the law allows.</li>
        <li>We may change these terms. If a change matters, we say so in the app before it takes effect.</li>
      </ul>
    </LegalPage>
  );
}

export function PrivacyPage() {
  return (
    <LegalPage title="Privacy">
      <p>
        {brand.name} collects only what it needs to split costs, does not sell data, and shows no ads. There are no trackers or advertising SDKs in the
        website or the apps.
      </p>
      <h2>What we store</h2>
      <ul>
        <li><strong>Account:</strong> your name, email address, and how you sign in (an Apple or Google account id, or a passkey’s public key). We never store passwords.</li>
        <li><strong>What you enter:</strong> groups, friends, expenses, payments, comments, notes and receipt photos. People in a group or an expense with you can see them.</li>
        <li><strong>Settings:</strong> your currency, notification choices, and the payment app handles you choose to share with friends.</li>
        <li><strong>Receipt credits:</strong> how many you have, and a record of each top-up and refund. Payment details stay with Apple, Google or Stripe; we never see your card.</li>
        <li><strong>Technical data:</strong> sign-in sessions, push notification tokens, and short-lived server logs to keep the service working and safe.</li>
      </ul>
      <h2>Who else sees it</h2>
      <ul>
        <li><strong>Cloudflare</strong> hosts the service and stores the data.</li>
        <li><strong>Resend</strong> sends our emails (sign-in codes, invitations, reminders, summaries).</li>
        <li><strong>Apple and Google</strong> handle sign-in if you use them, push notifications, and app store purchases.</li>
        <li><strong>Stripe</strong> handles receipt credit payments on the web.</li>
        <li><strong>Anthropic or OpenAI</strong> receive a receipt photo when you ask the AI to read it, or the text you type when you ask it to assign items. We ask them not to keep it for training.</li>
        <li><strong>Frankfurter</strong> (European Central Bank rates) for currency conversion; it receives no personal data.</li>
      </ul>
      <h2>Your choices</h2>
      <ul>
        <li>Download all your data as a file at any time (Settings, “Your data”).</li>
        <li>Turn emails and notifications off in Settings.</li>
        <li>Delete your account in Settings. Your name, email, sign-in methods, settings and AI keys are removed at once. Expenses you shared with friends stay in their history as “Deleted user”, because their balances depend on them.</li>
        <li>Receipt photos are kept with the receipt so the group can check it. Deleting the receipt deletes the photo.</li>
      </ul>
      <h2>Children</h2>
      <p>{brand.name} is not meant for children under 13, and we do not knowingly collect their data.</p>
      <h2>Changes</h2>
      <p>If we change this policy in a way that matters, we say so in the app first.</p>
    </LegalPage>
  );
}
