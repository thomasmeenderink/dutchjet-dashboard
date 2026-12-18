# Dutch Jet dashboard

Het eigen dashboard van Dutch Jet, op **https://dashboard.dutchjet.nl**. Het laat zien wat bezoekers op www.dutchjet.nl doen en hoe de site in Google scoort.

## Waar komen de cijfers vandaan?
- **Bezoekers, vluchten, aanvragen en contact:** uit [GoatCounter](https://dutchjet.goatcounter.com). De teller zit in `js/site.js` van de website-repository `dutchjet`.
- **SEO:** uit Google Search Console.

Het dashboard haalt de cijfers live op in de browser van wie ingelogd is. Er staan geen cijfers of geheime sleutels in deze code. Zonder login zie je alleen het inlogscherm.

## Iemand toegang geven
1. **GoatCounter:** voeg de persoon toe in GoatCounter (Settings → Users). Die persoon maakt daarna zelf een sleutel aan onder *API* (alleen *Read statistics*) en logt daarmee in op het dashboard.
2. **SEO-cijfers:**
   - voeg de persoon toe in Search Console (Instellingen → Gebruikers en rechten);
   - zet het e-mailadres in Google Cloud bij de testgebruikers van het project (Google Auth Platform → Audience → Test users).

Toegang intrekken: haal de persoon weg in GoatCounter en Search Console.

## Instellingen
Alle instellingen staan in `js/config.js`.
