# Private photo selection

Two people select photos; the owner sees the final list. This repository holds code only, never photos.
GitHub Pages serves the page. Firebase (free Spark plan, no card) holds logins, the photo list and selections.
Photos stay in Google Drive and are shown from there, so the Drive folder must stay shared by link.

## Setup

1. Create a Firebase project on the Spark plan, add a web app, and put its config in `config.js`.
2. Authentication: enable Email/Password, then add three users with long, different passwords:
   `USERNAME@wedding.example`. People type only the username on the site.
3. Authentication > Settings > User actions: turn off "Enable create (sign-up)".
4. Create the Firestore database, then `firebase deploy --only firestore:rules --project PROJECT_ID`,
   using a private copy of `firestore.rules` with the real usernames in `isUser('owner')`, `isUser('sister')`, `isUser('brother')`
   and `isUser(who)` (see `live/`, which is not on GitHub).
   Do steps 2 and 3 before this one, so nobody else can register those names.
5. Publish this folder with GitHub Pages.
6. Enable the Google Drive API in the project and allow it on the Firebase browser key.
7. Sign in as the owner, press **Change Drive link**, paste the folder link and enter the two usernames.
   Press **Update photos** again whenever photos are added to the folder.

Anyone who has the Drive link can open the photos without a login.

## Check

`firebase emulators:exec --project demo-wedding "node test.mjs"` (needs Java 21+)
