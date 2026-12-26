# To do

## 1. Firebase and Google Cloud security (do these together)

- [ ] **Lock the Firebase web settings** (Google Cloud → APIs & Services → Credentials → the "Browser key")
  - Website restriction: `https://minihishto.github.io/*` and `http://localhost:8080/*`
  - API restriction: only Identity Toolkit (sign-in), Token Service and Cloud Firestore
- [ ] **Invite-only multi-user**
  - Each user signs in with Google and gets private rides at `users/{uid}/trips`
  - An invite list that only the owner can change; users not on it are refused by the rules
  - Rules change from "owner only" to "each invited user, own data only"
  - Write rule tests first (invited user, uninvited user, other user's rides, not signed in)
  - Worker: short links for any invited user; Google photos owner-only or a small daily limit per user
  - Short privacy page (what is stored: email, rides)
- [ ] **Public library** (after invite-only works)
  - "Publish" switch on a ride puts a copy in `library/{ride}`; "Unpublish" removes it
  - Public copies leave out riders and notes
  - Library page: browse, filter by prefecture and city, "Copy to my rides"
  - Everyone (invited) can read the library; only the author can change or delete their copy; owner can unpublish anything

## 2. Google photos and stars (Cloudflare Worker, part 2)

- [ ] Google Maps key stored only as a Cloudflare Secret; key restricted to the Places API; daily quota in Google Cloud; budget alert
- [ ] Only Google's first photo per stop; load when the card scrolls into view; keep in memory for the session
- [ ] Save only the place ID (`pid`) in Firestore, never photos or ratings (Google's terms)

## Later ideas

- [ ] "My places" list, so custom place names survive even if the ride holding them is deleted
- [ ] Split `index.html` into `index.html`, `style.css`, `app.js`
