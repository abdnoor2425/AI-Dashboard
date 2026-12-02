# This copy is Sam's simple edition

This page is for the AI that installs or updates this copy. A person can follow it too.

This is the same AI-Dashboard as everyone else's, with three things made simpler:

- **Overview** is one calm screen with the numbers that matter.
- **Needs you** shows two buttons: one opens Gmail, one opens Linear.
- **Website** shows one button that opens Google Search Console.

Every other page is the same, and **Reviews** has a button that opens Sam's video site (the `reviews` link in `edition.json`).

## Where it lives

The `sam` branch of https://github.com/abdnoor2425/AI-Dashboard. That branch always holds the newest version: every change made to the standard dashboard is merged into it automatically.

## Install it

Follow [INSTALL.md](INSTALL.md), with one change in step 2. Download this branch:

```bash
git clone --branch sam https://github.com/abdnoor2425/AI-Dashboard.git
```

## Update it

When Sam says "update my dashboard", run this in the AI-Dashboard folder:

```bash
npm run update
```

It downloads the newest `sam` version, builds it and restarts the app. Everything Sam saved stays, because the `.keystone` folder is never touched.

## Rules

- Stay on the `sam` branch. Do not switch this copy to `main`, and do not run `git pull origin main`.
- Do not change `edition.json`. It must say `"simple"`, and it holds the link of Sam's video site.
- Never delete the `.keystone` folder. It holds Sam's data and sign-ins.
- If `npm run update` stops with a message, read it, fix what it names and run it again. If files of the dashboard were changed on this computer, ask Sam before discarding them.
