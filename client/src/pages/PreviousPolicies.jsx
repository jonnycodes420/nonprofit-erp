// The two policies as they read before FIX-177, word for word, kept one link away from the new ones.
//
// The Terms and the privacy policy both promise 14 days' notice of a material change. Until the new
// versions take effect (shared/terms.json, and EFFECTIVE in PrivacyPage.jsx), THESE are in effect, so
// nothing here is corrected, including what the new versions correct. After that date this file, its two
// routes in main.jsx and the links to it can go.
import { Link } from "react-router-dom";
import { LEGAL_ENTITY_NAME, LEGAL_ENTITY_STATE, LEGAL_ENTITY_ADDRESS_LINE } from "../../../shared/legalEntity";
import TERMS from "../../../shared/terms.json";
import { PolicyNav, policyStyles as S, EFFECTIVE, PREVIOUS_UPDATED } from "./PrivacyPage";

const LINE = S.h2.borderTop, CELL = { textAlign: "left", verticalAlign: "top", borderBottom: LINE, lineHeight: 1.6 };
// The old Terms' provider table, which scrolls inside its own box on a phone.
const T = {
  wrap: { overflowX: "auto", margin: "0 0 16px", WebkitOverflowScrolling: "touch" },
  table: { borderCollapse: "collapse", width: "100%", minWidth: 560, fontSize: 13.5, color: S.p.color },
  th: { ...CELL, padding: "8px 12px 8px 0", fontWeight: 700, color: S.h1.color },
  td: { ...CELL, padding: "10px 12px 10px 0" },
};

function Previous({ title, updated, until, now, children }) {
  return (
    <div style={S.page}>
      <PolicyNav />
      <div style={S.body}>
        <h1 style={S.h1}>{title}</h1>
        <p style={S.meta}>Last updated: {updated}</p>
        <p style={S.p} data-testid="policy-previous"><strong>This is the earlier version.</strong> It applies until {until}, when <Link to={now} style={S.a}>the new version</Link> takes effect.</p>
        {children}
      </div>
    </div>
  );
}

export function PreviousPrivacy() {
  return (
    <Previous title="Privacy Policy" updated={PREVIOUS_UPDATED} until={EFFECTIVE} now="/privacy">
        <p style={S.p}>Steward is operated by <strong>{LEGAL_ENTITY_NAME}</strong>, a {LEGAL_ENTITY_STATE} limited liability company, {LEGAL_ENTITY_ADDRESS_LINE}, which is the controller of the personal information described below.</p>

        <p style={S.p}>This Privacy Policy describes how Steward ("we," "us," or "our") collects, uses, and shares information when you use our platform. By using Steward, you agree to the practices described in this policy.</p>

        <h2 style={S.h2}>1. Information We Collect</h2>
        <p style={S.p}><strong>Account Information.</strong> When you create an account we collect your name, email address, organization name, and password (stored as a bcrypt hash, never in plaintext).</p>
        <p style={S.p}><strong>Donor and Organization Data.</strong> We store all data you import or enter into the platform, including donor records, contact information, giving history, grant data, financial records, and notes ("Your Data"). This data belongs to you, see Section 4.</p>
        <p style={S.p}><strong>Usage Data.</strong> We collect information about how you use the Service, including pages visited, features used, and actions taken. This helps us improve the platform.</p>
        <p style={S.p}><strong>Payment Information.</strong> Subscription billing is handled by Stripe. We do not store your full payment card details, Stripe processes and stores payment information under their own privacy policy.</p>
        <p style={S.p}><strong>Communications.</strong> If you contact us by email or through the support widget, we retain those communications to help resolve your issue and improve our service.</p>
        <p style={S.p}><strong>Phone Alerts.</strong> If you turn on alerts, we store, encrypted, the address your browser gives us for that device, along with its type and the date you turned it on. We delete it when you remove the device or sign out.</p>
        <p style={S.p}><strong>Cookies and Local Storage.</strong> We use browser localStorage to store your authentication token and session preferences. We do not use third-party advertising cookies.</p>

        <h2 style={S.h2}>2. How We Use Your Information</h2>
        <p style={S.p}>We use information collected to:</p>
        <ul style={S.ul}>
          <li style={S.li}>Provide, operate, and maintain the Steward platform</li>
          <li style={S.li}>Process transactions and send billing-related communications</li>
          <li style={S.li}>Respond to support requests and troubleshoot issues</li>
          <li style={S.li}>Send product updates, security notices, and service announcements</li>
          <li style={S.li}>Improve and develop new features based on usage patterns</li>
          <li style={S.li}>Comply with legal obligations</li>
        </ul>
        <p style={S.p}>We do not use Your Data (donor records, financial data, etc.) to train AI models or for any purpose other than providing the Service to you.</p>

        <h2 style={S.h2}>3. AI Features</h2>
        <p style={S.p}>Steward uses Anthropic's Claude API to power AI features such as donor briefings, grant strategy, and email drafting. When you use an AI feature, relevant context (donor records, interaction history) is sent to Anthropic's API to generate a response. Anthropic's data handling is governed by their <a href="https://www.anthropic.com/privacy" style={S.a} target="_blank" rel="noopener noreferrer">Privacy Policy</a>.</p>
        <p style={S.p}>AI-generated content is not stored by Anthropic for training purposes under our API agreement. You should not submit sensitive personal data (e.g., Social Security numbers, medical information) into AI prompts.</p>

        <h2 style={S.h2}>4. Data Ownership and Storage</h2>
        <p style={S.p}>You retain full ownership of all data you enter into Steward. We do not claim any rights over Your Data.</p>
        <p style={S.p}>Your Data is stored in PostgreSQL databases hosted by Supabase on servers located in the United States. Data is encrypted at rest and in transit (TLS 1.2+).</p>
        <p style={S.p}>You can export Your Data at any time from within the application. Upon account termination, you may request a data export within 30 days; after that period, we may permanently delete Your Data.</p>

        <h2 style={S.h2}>5. Third-Party Services</h2>
        <p style={S.p}>We use the following third-party services to operate Steward:</p>
        <ul style={S.ul}>
          <li style={S.li}><strong>Supabase</strong> database hosting (United States)</li>
          <li style={S.li}><strong>Railway</strong> backend server hosting and storage of the files you upload (United States)</li>
          <li style={S.li}><strong>Vercel</strong> frontend hosting and analytics (United States)</li>
          <li style={S.li}><strong>Stripe</strong> payment processing; governed by <a href="https://stripe.com/privacy" style={S.a} target="_blank" rel="noopener noreferrer">Stripe's Privacy Policy</a></li>
          <li style={S.li}><strong>Resend</strong> transactional email delivery</li>
          <li style={S.li}><strong>Anthropic</strong> AI API for in-app AI features</li>
          <li style={S.li}><strong>Apple, Google, Mozilla and Microsoft</strong> deliver the phone and computer alerts you turn on. Each alert is encrypted, so they can't read it.</li>
          <li style={S.li}><strong>Google Gmail API</strong> if you connect your Gmail account, we access your Gmail to sync donor email history and send emails on your behalf. We request only the minimum necessary scopes and do not read emails unrelated to donors in your Steward account.</li>
          <li style={S.li}><strong>Intercom</strong> customer support chat widget</li>
          <li style={S.li}><strong>Sentry</strong> error monitoring (may capture anonymized error traces)</li>
          <li style={S.li}><strong>PostHog</strong> product analytics (United States): which pages and buttons staff use in the app and on our website, and recordings of app sessions in which every word on screen and everything typed is hidden, so we can see where Steward is hard to use. It never runs on donors' giving or portal pages and receives no donor names, emails or gift amounts.</li>
        </ul>
        <p style={S.p}>We do not sell, rent, or share Your Data with third parties for marketing or advertising purposes.</p>

        <h2 style={S.h2}>6. Gmail Integration</h2>
        <p style={S.p}>If you choose to connect a Gmail account, Steward requests access to read and send Gmail messages. We use this access solely to:</p>
        <ul style={S.ul}>
          <li style={S.li}>Sync email conversations with donors already in your Steward account</li>
          <li style={S.li}>Send emails to donors on your behalf from within Steward</li>
        </ul>
        <p style={S.p}>We do not read, store, or process Gmail messages unrelated to donors in your Steward account. You can disconnect Gmail at any time from Settings. Disconnecting revokes our access token and stops all Gmail syncing.</p>
        <p style={S.p}>Steward's use of Gmail data complies with the <a href="https://developers.google.com/terms/api-services-user-data-policy" style={S.a} target="_blank" rel="noopener noreferrer">Google API Services User Data Policy</a>, including the Limited Use requirements.</p>

        <h2 style={S.h2}>7. Data Retention</h2>
        <p style={S.p}>We retain Your Data for as long as your account is active. If you cancel your subscription, your account enters a 30-day grace period during which your data is preserved and exportable. After 30 days, your data may be permanently deleted.</p>
        <p style={S.p}>We retain account information (name, email, billing records) for up to 7 years to comply with applicable tax and accounting laws.</p>
        <p style={S.p}>Password reset tokens expire after 1 hour and are permanently invalidated after use.</p>

        <h2 style={S.h2}>8. Your Rights</h2>
        <p style={S.p}>Depending on where you are located, you may have the following rights regarding your personal information:</p>
        <ul style={S.ul}>
          <li style={S.li}><strong>Access</strong> request a copy of the personal information we hold about you</li>
          <li style={S.li}><strong>Correction</strong> request that we correct inaccurate information</li>
          <li style={S.li}><strong>Deletion</strong> request that we delete your personal information</li>
          <li style={S.li}><strong>Portability</strong> request your data in a machine-readable format</li>
          <li style={S.li}><strong>Opt-out</strong> opt out of non-essential communications</li>
        </ul>
        <p style={S.p}>To exercise any of these rights, contact us at <a href="mailto:privacy@stewardapp.dev" style={S.a}>privacy@stewardapp.dev</a>. We will respond within 30 days.</p>
        <p style={S.p}>California residents: Steward does not sell personal information as defined under the California Consumer Privacy Act (CCPA). You have the right to know what personal information is collected about you and to request its deletion.</p>

        <h2 style={S.h2}>9. Children's Privacy</h2>
        <p style={S.p}>Steward is not directed to children under 13 years of age. We do not knowingly collect personal information from children under 13. If we learn we have collected such information, we will delete it promptly.</p>

        <h2 style={S.h2}>10. Security</h2>
        <p style={S.p}>We implement industry-standard security measures including encrypted data transmission (TLS), encrypted storage at rest, access controls, and regular security reviews. However, no system is completely secure. In the event of a data breach affecting your organization's data, we will notify you as required by applicable law.</p>

        <h2 style={S.h2}>11. Changes to This Policy</h2>
        <p style={S.p}>We may update this Privacy Policy from time to time. We will notify you of material changes via email or a notice within the Service at least 14 days before they take effect. Continued use after the effective date constitutes acceptance.</p>

        <h2 style={S.h2}>12. Governing Law</h2>
        <p style={S.p}>This Privacy Policy is governed by the laws of the Commonwealth of Kentucky, United States. Any disputes arising from this policy shall be resolved in the state or federal courts located in Kentucky.</p>
        <h2 style={S.h2}>13. Donor Accounts &amp; the Giving Network</h2>
        <p style={S.p}>This section applies if you create a personal donor account at stewardapp.dev/giving, or if your nonprofit joins the Steward network through self-serve signup.</p>
        <p style={S.p}><strong>What we collect for a donor account:</strong> your email address(es), a password (stored only as a one-way hash), and the links between your account and your giving records at organizations that use Steward. Your account is linked to an organization's records only when you prove control of the email address on those records, by clicking a link we send to that exact address. We never link records by name, address, or any guess.</p>
        <p style={S.p}><strong>Who sees what:</strong> Each nonprofit sees only its own relationship with you. We never share your giving at one organization with another. Your combined giving totals are computed for your eyes only, when you look at them, and are never stored where an organization could see them, and never shown to any organization. An organization cannot tell whether you have a donor account or where else you give.</p>
        <p style={S.p}><strong>Your controls:</strong> You can hide any organization from your dashboard at any time (this does not delete that organization's own records of your giving, their records of their donors are theirs). You can delete your account at any time from the Account tab: your account, its email addresses, and all its links are deleted. Each organization's own records of its donors are unaffected.</p>
        <p style={S.p}><strong>No data sale:</strong> We do not sell your personal information, and we do not use your cross-organization giving for advertising, recommendations, or any purpose other than showing it to you.</p>
        <p style={S.p}><strong>For nonprofits joining the network:</strong> we collect your organization's name, EIN, website, and a contact email; we verify your EIN against the IRS's published tax-exempt organization list and record the verification result and our listing decisions.</p>
        <p style={S.p}>Questions about any of this: <a href="mailto:privacy@stewardapp.dev" style={S.a}>privacy@stewardapp.dev</a>.</p>

        <h2 style={S.h2}>14. Contact</h2>
        <p style={S.p}>For questions about this Privacy Policy or to exercise your privacy rights, contact us at <a href="mailto:privacy@stewardapp.dev" style={S.a}>privacy@stewardapp.dev</a>.</p>
        <p style={S.p}>For general legal inquiries, contact <a href="mailto:legal@stewardapp.dev" style={S.a}>legal@stewardapp.dev</a>.</p>
    </Previous>
  );
}

export function PreviousTerms() {
  return (
    <Previous title="Terms of Service" updated={TERMS.previousUpdated} until={TERMS.effective} now="/terms">
        <p style={S.p}>Steward is operated by <strong>{LEGAL_ENTITY_NAME}</strong>, a {LEGAL_ENTITY_STATE} limited liability company, {LEGAL_ENTITY_ADDRESS_LINE}. In these Terms, "Steward," "we," "us," and "our" mean {LEGAL_ENTITY_NAME}.</p>

        <p style={S.p}>Please read these Terms of Service ("Terms") carefully before using Steward. By accessing or using Steward, you agree to be bound by these Terms. If you do not agree, do not use the service.</p>

        <h2 style={S.h2}>1. Acceptance of Terms</h2>
        <p style={S.p}>By creating an account or using the Steward platform ("Service"), you agree to these Terms on behalf of yourself and the organization you represent. You represent that you have authority to bind your organization to these Terms.</p>

        <h2 style={S.h2}>2. Description of Service</h2>
        <p style={S.p}>Steward is a Software-as-a-Service (SaaS) customer relationship management platform designed for nonprofits, churches, and mission-driven organizations. The Service includes tools for donor management, grant tracking, email campaigns, financial reporting, and related features.</p>
        <p style={S.p}>We reserve the right to modify, suspend, or discontinue any aspect of the Service at any time with reasonable notice.</p>

        <h2 style={S.h2}>3. User Accounts and Responsibilities</h2>
        <p style={S.p}>You are responsible for:</p>
        <ul style={S.ul}>
          <li style={S.li}>Maintaining the confidentiality of your account credentials</li>
          <li style={S.li}>All activity that occurs under your account</li>
          <li style={S.li}>Ensuring that all users you invite comply with these Terms</li>
          <li style={S.li}>Providing accurate and complete registration information</li>
          <li style={S.li}>Promptly notifying us of any unauthorized account access at <a href="mailto:legal@stewardapp.dev" style={S.a}>legal@stewardapp.dev</a></li>
        </ul>
        <p style={S.p}>You must be at least 18 years old to use the Service. Accounts may not be shared between organizations.</p>

        <h2 style={S.h2}>4. Payment and Billing</h2>
        <p style={S.p}><strong>One Plan.</strong> There is one plan, and everything is included: the CRM, Fundraising, Volunteers and the Agent. There is no per-user charge, no platform fee on gifts, and no long contract. Monthly plans are month to month, with no term and no minimum. A yearly plan is paid once a year, in advance, for the year ahead.</p>
        <p style={S.p}><strong>Your Price.</strong> Your price depends on the size of your donor file. Your monthly or yearly price and the one-time setup fee are set out in the quote or order you sign with Steward, and are shown again at checkout and in Settings &rarr; Billing. Prices are in USD.</p>
        <p style={S.p}><strong>Setup Fee.</strong> The one-time setup fee covers moving your data in and setting Steward up with you. If you sign an order, the fee is added to your first subscription charge, and nothing is charged the day you sign. If you sign up on a checkout page without an order, the fee is charged that day. Either way, the page you sign shows the amount and the day it is charged. It is charged once, and it is not refunded once setup has started.</p>
        <p style={S.p}><strong>First Charge.</strong> Your monthly or yearly price starts on the first-charge date shown on your order or checkout page, and again in Settings &rarr; Billing. Unless your order names a different date, it is thirty days after you sign. You may cancel at any time before that date and no subscription charge is made. Nothing that happens before that date, importing your data, importing it again, or rescheduling onboarding, changes it.</p>
        <p style={S.p}><strong>Reminder before the first charge.</strong> Seven days before the first charge we email your account administrator the date, the amount, the last four digits of the card on file, and a link that cancels the subscription in one click.</p>
        <p style={S.p}><strong>Moving Bands.</strong> Steward counts your records each month. If you are over your band two months running, the owner of the account gets a note in the product and by email. Any change waits at least thirty days after that note and happens only if the owner agrees. Moving down to a smaller band happens at your next renewal, at the owner's request.</p>
        <p style={S.p}><strong>Earlier and Custom Prices.</strong> An organization on an earlier plan or a custom price agreed with Steward keeps that price until the end date stated for it, and is never moved to a band price automatically.</p>
        <p style={S.p}><strong>Billing.</strong> Subscriptions are billed in advance for the period you chose. You authorize us to charge your payment method for all fees incurred. All fees, including the setup fee once setup has started, are non-refundable except as required by law or expressly stated herein.</p>
        <p style={S.p}><strong>Cancellation.</strong> You may cancel your subscription at any time through the billing portal in Settings. Cancellation takes effect at the end of the current billing period. You retain access to the Service until that date. On a yearly plan you may cancel at any time; it will not renew, you keep full access until the end of the year you paid for, and that year is not refunded except where the law requires it.</p>
        <p style={S.p}><strong>Failed Payments.</strong> If payment fails, we will attempt to retry. If payment is not resolved within 7 days, your account may be suspended. Your data is retained for 30 days after suspension before deletion.</p>
        <p style={S.p}><strong>Price Changes.</strong> We may change the price of the plan with 30 days' written notice. A change never applies to a period you have already paid for, and continued use after the notice period is acceptance of the new price.</p>

        <h2 style={S.h2}>5. Data Ownership</h2>
        <p style={S.p}>You retain full ownership of all data you import, enter, or generate within the Service, including donor records, financial data, and documents ("Your Data").</p>
        <p style={S.p}>You grant us a limited license to store and process Your Data solely as necessary to provide the Service. We do not sell, rent, or share Your Data with third parties for marketing purposes.</p>
        <p style={S.p}>You are responsible for ensuring you have lawful authority to import and store donor information, and that doing so complies with applicable privacy laws.</p>

        <h2 style={S.h2}>6. Acceptable Use</h2>
        <p style={S.p}>You agree not to use the Service to:</p>
        <ul style={S.ul}>
          <li style={S.li}>Violate any applicable law or regulation</li>
          <li style={S.li}>Send unsolicited bulk email (spam) or harass individuals</li>
          <li style={S.li}>Upload malicious code, viruses, or harmful content</li>
          <li style={S.li}>Attempt to gain unauthorized access to any system or network</li>
          <li style={S.li}>Reverse engineer, decompile, or attempt to extract source code</li>
          <li style={S.li}>Resell or sublicense the Service without our written permission</li>
          <li style={S.li}>Use the Service in ways that compete with Steward</li>
        </ul>
        <p style={S.p}>We reserve the right to suspend or terminate accounts that violate this policy without refund.</p>

        <h2 style={S.h2}>7. Privacy and Data Security</h2>
        <p style={S.p}>Our collection and use of personal information is governed by our <Link to="/privacy" style={S.a}>Privacy Policy</Link>, which is incorporated into these Terms by reference.</p>
        <p style={S.p}>We implement industry-standard security measures including encrypted data transmission (TLS), encrypted storage, and access controls. However, no system is completely secure, and we cannot guarantee absolute security.</p>
        <p style={S.p}>In the event of a data breach affecting your organization's data, we will notify you as required by applicable law.</p>

        <h2 style={S.h2}>8. Intellectual Property</h2>
        <p style={S.p}>The Service, including its software, design, logos, and content, is owned by Steward and protected by copyright, trademark, and other intellectual property laws. These Terms do not grant you any rights in our intellectual property.</p>
        <p style={S.p}>"Steward" and the Steward logo are trademarks of Steward. You may not use them without our prior written consent.</p>

        <h2 style={S.h2}>9. Termination</h2>
        <p style={S.p}>Either party may terminate these Terms at any time. You may terminate by canceling your subscription and ceasing use of the Service. We may terminate or suspend your access immediately if you materially breach these Terms.</p>
        <p style={S.p}>Upon termination, your right to use the Service ceases immediately. You may request an export of Your Data within 30 days of termination. After 30 days, we may permanently delete Your Data.</p>

        <h2 style={S.h2}>10. Limitation of Liability</h2>
        <p style={S.p}>TO THE MAXIMUM EXTENT PERMITTED BY LAW, STEWARD AND ITS OFFICERS, EMPLOYEES, AND AGENTS SHALL NOT BE LIABLE FOR ANY INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, OR PUNITIVE DAMAGES, INCLUDING BUT NOT LIMITED TO LOSS OF PROFITS, DATA, OR GOODWILL, ARISING FROM YOUR USE OF OR INABILITY TO USE THE SERVICE.</p>
        <p style={S.p}>IN NO EVENT SHALL OUR TOTAL LIABILITY TO YOU EXCEED THE GREATER OF (A) THE AMOUNT YOU PAID US IN THE 12 MONTHS PRIOR TO THE CLAIM OR (B) $100.</p>
        <p style={S.p}>SOME JURISDICTIONS DO NOT ALLOW LIMITATIONS ON CERTAIN WARRANTIES OR LIABILITIES, SO SOME OF THE ABOVE MAY NOT APPLY TO YOU.</p>

        <h2 style={S.h2}>11. Disclaimer of Warranties</h2>
        <p style={S.p}>THE SERVICE IS PROVIDED "AS IS" AND "AS AVAILABLE" WITHOUT WARRANTIES OF ANY KIND, EITHER EXPRESS OR IMPLIED, INCLUDING WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, OR NON-INFRINGEMENT. WE DO NOT WARRANT THAT THE SERVICE WILL BE UNINTERRUPTED, ERROR-FREE, OR SECURE.</p>

        <h2 style={S.h2}>12. Governing Law</h2>
        <p style={S.p}>These Terms are governed by the laws of the Commonwealth of Kentucky, United States, without regard to its conflict-of-law provisions. Any dispute arising from these Terms shall be resolved in the state or federal courts located in Kentucky, and you consent to personal jurisdiction there.</p>

        <h2 style={S.h2}>13. Changes to Terms</h2>
        <p style={S.p}>We may update these Terms from time to time. We will notify you of material changes via email or a notice within the Service at least 14 days before they take effect. Continued use after the effective date constitutes acceptance.</p>
        <h2 style={S.h2}>14. Connected Giving Sources</h2>
        <p style={S.p}><strong>Steward never holds or moves your money.</strong> You keep whatever you take gifts through today. When you connect a giving source (PayPal, Zeffy, your own Stripe account, Givebutter), Steward reads completed gifts from it and records them on your donor records. It does not hold funds, initiate payments, issue refunds, cancel or alter a donor&apos;s recurring gift, or change anything in your account with that provider. Access is read-only, and you can disconnect at any time from Settings; the gifts already read stay on your records, because the money did arrive that way.</p>
        <p style={S.p}><strong>The credentials you provide.</strong> You represent that you are authorized to grant access to the accounts you connect, and you agree to provide read-scoped credentials where the provider offers them. Credentials are encrypted before storage and are never displayed back to you or to us after they are saved. Disconnecting a source destroys the stored credential. We are not responsible for what a credential broader than read access permits at the provider, which is why we ask for the narrowest one each provider supports.</p>
        <p style={S.p}><strong>What Steward does not guarantee.</strong> Steward reads on a schedule and depends on each provider&apos;s own API and publication delays; it is not a real-time feed and is not a system of record for your provider account. Your provider&apos;s own statements remain authoritative for what you received. Cash App and Venmo offer no way for software to read an account, so gifts taken through them are recorded only from statement files you upload.</p>
        <h2 style={S.h2}>15. Donor Accounts &amp; the Nonprofit Network</h2>
        <p style={S.p}><strong>Donor accounts</strong> are personal, free, and optional. You agree to register only email addresses you control. You may delete your account at any time; deletion removes your account and its links but does not alter any nonprofit's own records of its donors. Each nonprofit sees only its own relationship with you, we never share your giving at one organization with another.</p>
        <p style={S.p}><strong>Nonprofit network signup (Portal tier):</strong> by applying you represent that the information you provide, organization name, EIN, website, contact email, is truthful and that you are authorized to act for the organization. Listings are granted only after EIN verification against the IRS tax-exempt list, completed Stripe onboarding (donations settle only into your organization's own Stripe account, Steward never holds funds), and human review. We may decline, hold, or remove a listing at any time, and listings are automatically suspended if an EIN leaves the IRS list or a Stripe account is disconnected or restricted. Content you publish to donor-facing surfaces (impact updates, branding) must be truthful and yours to publish. The Portal tier covers the donor portal, gift recording, receipts, and impact updates; it does not include the Steward CRM.</p>
        <h2 style={S.h2}>16. Service Providers (Subprocessors)</h2>
        <p style={S.p}>Steward uses the following third parties to run the Service. Each sees only what the table says, uses it only to provide its part of the Service, and is bound not to use it for anything else. We will give notice within the Service before adding a subprocessor that receives donor data.</p>
        <div style={T.wrap}>
        <table style={T.table}>
          <thead>
            <tr><th style={T.th}>Provider</th><th style={T.th}>Purpose</th><th style={T.th}>What it receives</th><th style={T.th}>Location</th></tr>
          </thead>
          <tbody>
            <tr>
              <td style={T.td}><strong>Resend</strong></td>
              <td style={T.td}>sending email on your behalf, appeals, receipts, statements, reminders, sequences</td>
              <td style={T.td}>the recipient&apos;s email address, the subject and the message body, which for a receipt includes a donor&apos;s name, gift amount and date</td>
              <td style={T.td}>United States</td>
            </tr>
            <tr>
              <td style={T.td}><strong>Anthropic</strong></td>
              <td style={T.td}>reading amounts from check photographs an organization chooses to upload, and drafting text from an organization&apos;s own records on its instruction</td>
              <td style={T.td}>the check photograph alone (no donor record, and no name lookup outside your organization), or the instruction, your vocabulary and the rows Steward selected for it. Images and records are <strong>not retained by the provider for training</strong>. Off until you enable it, and switchable off per organization in Settings</td>
              <td style={T.td}>United States</td>
            </tr>
            <tr>
              <td style={T.td}><strong>Supabase</strong></td>
              <td style={T.td}>hosting the Service&apos;s database</td>
              <td style={T.td}>every record you store in Steward: people, gifts, notes, users and settings, encrypted in transit and at rest</td>
              <td style={T.td}>United States</td>
            </tr>
            <tr>
              <td style={T.td}><strong>Railway</strong></td>
              <td style={T.td}>running the Service, and storing the files you upload</td>
              <td style={T.td}>everything Steward processes while it runs, its application logs, and uploaded files (photos, check images, logos, grant documents), encrypted in transit and at rest</td>
              <td style={T.td}>United States</td>
            </tr>
            <tr>
              <td style={T.td}><strong>Stripe</strong></td>
              <td style={T.td}>your own giving account, and separately Steward&apos;s own subscription billing</td>
              <td style={T.td}>for giving, what a donor enters at checkout, Steward never holds the funds; for billing, your organization&apos;s own payment details</td>
              <td style={T.td}>United States</td>
            </tr>
            <tr>
              <td style={T.td}><strong>The giving sources you connect</strong></td>
              <td style={T.td}>reading completed gifts from accounts you already hold (PayPal, Zeffy, Givebutter, Square)</td>
              <td style={T.td}>nothing. Steward only reads; see section 14</td>
              <td style={T.td}>per provider</td>
            </tr>
          </tbody>
        </table>
        </div>
        <p style={S.p}>Providers that receive nothing are listed so the table is the whole answer rather than the convenient part of it.</p>

        <h2 style={S.h2}>17. Contact</h2>
        <p style={S.p}>For questions about these Terms, contact us at <a href="mailto:legal@stewardapp.dev" style={S.a}>legal@stewardapp.dev</a>.</p>
    </Previous>
  );
}
