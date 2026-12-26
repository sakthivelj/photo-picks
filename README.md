# Pick My Frames

Wedding photographers get the photo selection from their clients. Anyone can sign up, create an event from a
Google Drive folder, choose how many people will select (1 to 10) and invite them by email. Each person swipes
through the photos and can select or unselect at any time.
The photographer sees selections live and can download the selected
originals, or copy them to their own Google Drive, from folders shared by link. Clients can do the same with their selection, unless the photographer turns downloads off for the event.
Clients can invite more people to the event, or share only their selected photos and photos of people they searched for in groups.

This repository holds code only, never photos. GitHub Pages serves the page. Firebase (free Spark plan, no card)
holds logins, photo names and selections. Photos stay in Google Drive.

- Front-page pictures (`film/`, made with AI) and pointer names: top of `film.js`. Colours and photo strength: top of `style.css`.
- `index.html`, `style.css`, `app.js`: the site. `film.js`: the pictures on the front page.
- `face.js`, `face-worker.js`, `models/`: finds people in the photos, in the browser only: yourself, and anyone whose face you tap and name. Face data is never uploaded, and signing out deletes it.
- `quota.js`: keeps Firestore use low. Taps are saved together 2 seconds after the last one, and live updates stop when the page is hidden for 5 minutes.
- `firestore.indexes.json`: turns off search indexes for the long lists of photo names, which nothing searches by. A field listed there cannot be used in a query.
- `firestore.rules`: who can see and change what. `drive-script/`: reads restricted folders of the site owner's Drive, and sends the emails from the owner's Gmail (their wording and design are at the end of `Code.gs`).

## Photo folders

- Photographers share the folder as "Anyone with the link". Anyone who has that link can open those photos.
- Only the site owner can also use a Restricted folder. It goes through `drive-script`, which runs with the owner's Drive
  access, so `firestore.rules` lets nobody else create a private event.

## Setup

1. Create a Firebase project on the Spark plan, add a web app, and put its config in `config.js`.
2. Authentication: enable Email/Password and Google, keep sign-up on, and add the site to the authorized domains.
3. Create the Firestore database, then `firebase deploy --only firestore:rules --project PROJECT_ID`, using a private
   copy of `firestore.rules` with the site owner's real email (see `live/`, which is not on GitHub).
   Then, from this folder, `firebase deploy --only firestore:indexes --project PROJECT_ID`. Always write `:indexes` here: without it, the
   rules of this folder would be deployed too, with the example email. If the project has other indexes, add them to the file first
   (`firebase firestore:indexes --project PROJECT_ID` lists them).
4. Authentication > Templates > Password reset > edit > Customize action URL: put the address of the site. Then a "verify your email"
   link cannot confirm an account that someone else made with a client's email. The site opens the password links itself.
5. Enable the Google Drive API in the project and allow it on the Firebase browser key.
6. For Restricted folders and good emails: at https://script.google.com, signed in as the site owner, make a project from the two files
   in `drive-script/`. Deploy > Web app, run as **Me**, access **Anyone**. Put its URL in `driveScript` in `config.js`.
   Use the account that owns the Firebase project: it makes the password links. Set `SITE` in `Code.gs` to your address.
   After changing `Code.gs`, use Manage deployments > Edit > New version, so the URL stays the same.
7. Publish this folder with GitHub Pages.

Free limits to know: Gmail sends to 100 people a day, of which 50 are kept for invitations (after that Firebase sends its plain emails, which often land in spam), and an event can hold about 10,000 photos.

## Check

After changing a `.js` file of the site or `style.css`, run `node test.mjs --stamp` so browsers fetch the new files.

`firebase emulators:exec --project demo-wedding "node test.mjs"` (needs Java 21+)

`firebase emulators:exec --project demo-wedding "node test-browser.mjs"` tries the page in Chrome with several tabs (once before: `npm i --no-save playwright`)
