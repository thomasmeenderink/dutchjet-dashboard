// Settings for the Dutch Jet dashboard. Nothing in here is secret: every visitor
// logs in with their own key (GoatCounter) or their own Google account.
window.DJ_CONFIG = {
  // GoatCounter site. After changing it, also change connect-src in index.html.
  goatcounter: 'https://dutchjet.goatcounter.com',
  // OAuth client ID from Google Cloud (ends in .apps.googleusercontent.com).
  // Empty: the SEO part shows that it still has to be connected.
  googleClientId: '817077601907-vsv282mr9nuua5dtkurtcoirl04upkhf.apps.googleusercontent.com',
  // Search Console property, e.g. 'sc-domain:dutchjet.nl'. Empty: picked automatically.
  searchConsoleSite: '',
  // the public site, for links to pages and flights
  site: 'https://www.dutchjet.nl'
};
