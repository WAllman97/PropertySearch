import "./AgentPortal.css";
import { COMPANY } from "../lib/company";

// Public privacy policy: /privacy. Apple needs a URL for this in App Store
// Connect, and links it from the app listing.
//
// Review whenever how data is used changes. Not legal advice.
const CONTACT_EMAIL = import.meta.env.VITE_CONTACT_EMAIL || "hello@viewpal.app";
const UPDATED = "7 December 2026";

function PrivacyPage() {
  return (
    <div className="booking-shell privacy-page">
      <header className="booking-header">
        <p className="eyebrow">ViewPal</p>
        <h1>Privacy policy</h1>
        <p className="muted">Last updated {UPDATED}</p>
      </header>

      <section className="card">
        <h3>Who we are</h3>
        <p>
          ViewPal is operated by {COMPANY.name}, a company registered in England and Wales
          (company number {COMPANY.number}), registered office {COMPANY.address}. {COMPANY.name} is
          the data controller for the personal data described here and is registered with the
          Information Commissioner's Office (registration number {COMPANY.ico}). Contact us at{" "}
          {CONTACT_EMAIL}.
        </p>
      </section>

      <section className="card">
        <h3>What we collect</h3>
        <ul>
          <li>
            <strong>Your account:</strong> email address and password (stored encrypted by our
            login provider; we never see it).
          </li>
          <li>
            <strong>Home buyers:</strong> your name, the properties you save, your notes, ratings
            and viewing times, the places you commute to (so we can work out journey times), and
            your saved searches (areas, a place and distance, or an area you draw on a map, plus
            price, bedrooms and type).
          </li>
          <li>
            <strong>Household:</strong> if you invite a partner, everyone in the household shares
            the same property list, notes, calendar and buying position.
          </li>
          <li>
            <strong>Buying position (optional):</strong> budget, deposit, whether you're buying
            with cash or a mortgage, mortgage agreement details (amount, lender, expiry), whether
            you have a home to sell, solicitor and moving timescale. You can also upload one
            document as proof (a mortgage agreement or proof of funds), stored privately.
          </li>
          <li>
            <strong>Cost estimates (optional):</strong> whether you're a first-time buyer, and
            your mortgage rate and term, used to estimate stamp duty and monthly payments. Only
            your household sees these.
          </li>
          <li>
            <strong>At viewings:</strong> photos you take, your must-haves checklist and your
            ticks against it. These stay private to your household; agents never see them.
          </li>
          <li>
            <strong>Viewing feedback (optional):</strong> after a viewing, your answer (for
            example "Maybe") and an optional short note.
          </li>
          <li>
            <strong>Offers:</strong> if you tell us an offer was accepted, the property and amount.
          </li>
          <li>
            <strong>Estate agents:</strong> your name, agency, branch, phone and email, the
            listings you add and the viewing times you publish. If a buyer invited you, which
            household did, and any setup call you book with us (time, phone or video, and any note
            you add).
          </li>
          <li>
            <strong>Viewing bookings:</strong> the name, email and phone number a buyer enters
            when booking, which we pass to the agent for that viewing.
          </li>
          <li>
            <strong>Agents not on ViewPal:</strong> if you ask for a viewing or invite an agent
            who isn't on ViewPal, the agent's name and email address you give us. Agents can ask
            us never to email them again.
          </li>
          <li>
            <strong>Phone notifications:</strong> if you turn them on, a notification token for
            your phone, so we can send you alerts. It's deleted when you log out or turn them off.
          </li>
        </ul>
        <p>
          We don't collect your phone's location or contacts, we only see photos you choose to
          add, and we don't track you across other apps or websites.
        </p>
      </section>

      <section className="card">
        <h3>How we use it</h3>
        <ul>
          <li>To run the app: show your properties, book and remind you of viewings.</li>
          <li>To send emails you'd expect: booking confirmations, cancellations and reminders.</li>
          <li>
            To give each viewing's agent the buyer's contact details, and each buyer the agent's.
          </li>
          <li>
            To send you new listings from agents that match your saved searches. Agents only see
            how many buyers a listing matches, never who.
          </li>
          <li>
            To show agents anonymous totals of buyer demand in an area: how many active buyers are
            looking there, the spread of their budgets and bedrooms, and (counting only buyers who
            share their buying position) how many are ready to proceed, plus how viewings there went.
            Agents never see who these buyers are, and finer figures only appear once at least five
            buyers or answers are behind them.
          </li>
          <li>
            To fill in an estate agent's work email when you ask for a viewing: we remember an
            address once the agent has answered a viewing request sent to it, and offer it to other
            buyers asking the same branch. This holds agents' work contact details, never buyers'.
            Agents can stop this with the "Stop requests to this address" link in any request email.
          </li>
          <li>
            If you ask an agent for a free valuation of the home you're selling, we share your name,
            email, phone number and the area of that home with that agent's branch so they can contact
            you. We keep a record of when you agreed. You can withdraw it in Settings, and the agent
            then no longer sees it.
          </li>
          <li>
            To show your buying position to agents whose homes you book a viewing for or report
            an accepted offer on, if you leave sharing switched on. It's marked as your own
            declaration, and those agents can open any proof document you've uploaded. You can
            switch sharing off or remove the document in Settings at any time.
          </li>
          <li>
            To ask the selling agent to confirm an offer you report as accepted. They see the
            amount and your name.
          </li>
          <li>
            To pass your viewing feedback to that viewing's agent, with your name. Agents can
            also share a report with the home's seller: it shows counts, dates, feedback, offers
            and price changes, but never buyers' names or contact details.
          </li>
          <li>
            To email a viewing request, with your name, contact details and the times you
            picked, to an agent who isn't on ViewPal, or to invite them to join.
          </li>
          <li>
            To email agents a monthly summary of what ViewPal did for their branch. It has totals
            only (for example, viewings booked), never individual buyers.
          </li>
          <li>
            If you sign up from an agent's invite link, or to keep a viewing you booked with them,
            to note which agent that was. They see how many buyers joined through them, never
            who.
          </li>
          <li>
            To arrange setup calls with agents, with a calendar invite by email.
          </li>
        </ul>
        <p>
          You choose what each agent gets: in Settings you can stop an agent seeing your buying
          position or sending you homes. Emails about new homes, price cuts and the monthly
          report have an unsubscribe link. Booking emails always go, because they're about
          viewings you've arranged.
        </p>
        <p>We don't sell your data or use it for advertising.</p>
      </section>

      <section className="card">
        <h3>Who processes it for us</h3>
        <ul>
          <li>Supabase: database and logins</li>
          <li>Vercel: hosting the app</li>
          <li>Resend: sending emails (sent from its servers in Ireland)</li>
          <li>Google Maps: journey times (only the addresses involved)</li>
          <li>HM Land Registry: local sold prices (only the postcodes near a saved home)</li>
          <li>Apple: delivering phone notifications</li>
          <li>postcodes.io: finding where places and postcodes are (only the place or postcode)</li>
          <li>OpenStreetMap: the map tiles shown when you draw a search area</li>
          <li>GitHub: runs our scheduled jobs and keeps our nightly backups, which are encrypted</li>
          <li>
            Cloudflare Turnstile: checks that booking and sign-up forms on our website are used by a
            person, not a bot (it looks at your browser, not your details)
          </li>
          <li>
            Stripe: takes estate agents' subscription payments on its own secure page. Card details
            go only to Stripe; we keep the branch's billing name, plan and payment status
          </li>
        </ul>
      </section>

      <section className="card">
        <h3>Keeping and deleting it</h3>
        <p>
          We keep your data while you have an account. You can delete your account in the app at
          any time. Buyers: Settings, then "Log out or delete account". This removes your login, and when the
          last person leaves a household, its properties, notes, searches and buying position too.
          Agents: the Settings tab, then "Delete my account" at the bottom, which removes their profile,
          listings and viewing times and tells buyers with upcoming viewings. You can also ask us
          to delete your data, or for a copy of it, by emailing {CONTACT_EMAIL}.
        </p>
        <p>
          Deleted data can stay in our encrypted backups for up to 30 days before it's gone for
          good. Viewing times that nobody booked are deleted the day after they pass.
        </p>
      </section>

      <section className="card">
        <h3>Your rights</h3>
        <p>
          Under UK data protection law you can ask to see, correct or delete your data, and you
          can complain to the Information Commissioner's Office (ico.org.uk). Contact us first at{" "}
          {CONTACT_EMAIL} and we'll help.
        </p>
      </section>
    </div>
  );
}

export default PrivacyPage;
