// Header and footer shared by the public guide pages, put in at build time
// by vite.config.js (<!--guide-top--> and <!--guide-foot-->).
export const GUIDE_TOP = `<a class="skip-link" href="#main">Skip to content</a>
    <header class="guide-top">
      <a class="brand" href="/"><img src="/favicon.svg" alt="" width="30" height="30" />ViewPal</a>
      <a class="top-link" href="/?ref=guide-header">Open the app</a>
    </header>`;

export const GUIDE_FOOT = `<footer class="guide-foot">
      <nav aria-label="ViewPal">
        <a href="/">ViewPal for buyers</a>
        <a href="/house-viewing-checklist">House viewing checklist</a>
        <a href="/cost-of-buying-calculator">Cost of buying calculator</a>
        <a href="/agents">For estate agents</a>
        <a href="/support">Help</a>
        <a href="/privacy">Privacy</a>
      </nav>
      <p>ViewPal helps you find, view and compare homes. Guides are general information, not financial or legal advice.</p>
    </footer>`;
