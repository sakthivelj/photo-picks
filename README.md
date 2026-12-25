# Private photo selection

Two people select photos in the family album; the owner sees the final list. The owner can also invite
other people by email, each to a private album of their own. This repository holds code only, never photos.
GitHub Pages serves the page. Firebase (free Spark plan, no card) holds logins, the photo list and selections.
Photos stay in Google Drive. The family folder must stay shared by link. Private album folders stay Restricted.

## Setup

1. Create a Firebase project on the Spark plan, add a web app, and put its config in `config.js`.
2. Authentication: enable Email/Password, then add three users with long, different passwords:
   `USERNAME@wedding.example`. People type only the username on the site.
3. Authentication > Settings > User actions: turn off "Enable create (sign-up)".
4. Create the Firestore database, then `firebase deploy --only firestore:rules --project PROJECT_ID`,
   using a private copy of `firestore.rules` with the real emails (see `live/`, which is not on GitHub).
   Do steps 2 and 3 before this one, so nobody else can register those names.
5. Publish this folder with GitHub Pages.
6. Enable the Google Drive API in the project and allow it on the Firebase browser key.
7. Sign in as the owner, press **Change Drive link**, and paste the folder link.
   Press **Update photos** again whenever photos are added to the folder.

Anyone who has the family Drive link can open those photos without a login.

## Private albums and invitations

Setup, once. It is free and needs no server:

1. Deploy the new `firestore.rules` (step 4 above, with the real emails in the private copy).
2. At https://script.google.com, signed in as the Drive owner, make a project from the two files in `drive-script/`
   (show `appsscript.json` under Project Settings). Deploy > New deployment > Web app, run as **Me**, access **Anyone**.
   Google asks for read access to Drive. The script gives out a photo only after the rules accept the caller's login.
3. Put the web app URL (ends in `/exec`) in `driveScript` in `config.js` and publish.
4. Make sure the three family logins exist, then turn **on** Authentication > Settings > User actions >
   "Enable create (sign-up)". A login without an invitation sees nothing.

Use: press **Invite user**, enter the email and that person's Drive folder link. They get Firebase's password email,
set a password and sign in. Pick their email in the album list to see their photos and selections, to update
the photos, or to press **Remove access**. Do not invite the owner's or the two family emails.

## Check

`firebase emulators:exec --project demo-wedding "node test.mjs"` (needs Java 21+)
