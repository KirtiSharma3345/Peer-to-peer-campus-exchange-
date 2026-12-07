# Campus Exchange

A peer-to-peer campus marketplace where students buy, sell, rent, swap and give away books, gadgets, cycles and hostel essentials, and chat with each other.

Built with plain HTML, CSS and JavaScript on the front end, and Node.js with built-in SQLite on the back end. **Nothing to `npm install`.**

## Files

| File | What it is |
|---|---|
| `index.html` | Every page of the site (home, books, post, chat, orders, dashboard, login, register, item, checkout) |
| `style.css` | All styling |
| `script.js` | Front-end logic and the textbook catalog |
| `server.js` | The whole back-end: API, database, security, and it serves the three files above |

## Run it

1. Install **Node.js 22.13 or newer** from https://nodejs.org (check with `node -v`).
2. Put the four files above in one folder and run:
   ```
   node server.js
   ```
3. Open **http://localhost:3000**. Open it from this address, not by double-clicking the HTML file.

Port busy? `PORT=3001 node server.js` (Windows PowerShell: `$env:PORT=3001; node server.js`).

The database is created in a `data/` folder next to `server.js`. Back it up, and do not commit it to GitHub. Delete the folder to reset everything.

## Features

- Accounts with scrypt-hashed passwords and HttpOnly session cookies
- Login lockout after repeated failures; forgot-password with a 6-digit OTP
- Listings to sell, rent, swap or give away, with search, filters and recommendations by branch and semester
- Textbook catalog by branch and semester
- Buyer-seller chat
- Checkout with server-side price calculation and atomic purchases, so two people can never buy the same item
- Demo payment gateway, or real payments with Razorpay
- Reviews (only the buyer of a paid order, one per order)

## Settings (optional)

Set these as environment variables, or in a `.env` file next to `server.js`:

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | Port to listen on |
| `HOST` | `127.0.0.1` | Use `0.0.0.0` to open the site to other devices or when deploying |
| `NODE_ENV` | `development` | Set `production` when deployed (HTTPS-only cookies, OTP never shown on screen) |
| `DB_FILE` | `data/campus.db` | Where the SQLite file lives |
| `APP_SECRET` | auto | Long random text for signing OTPs |
| `REQUIRE_COLLEGE_EMAIL` | `false` | Only allow college e-mail IDs at registration |
| `SEED_DEMO_DATA` | `true` | Sample listings, reviews and auto-replying demo sellers |
| `DEV_SHOW_OTP` | `true` | Show the OTP on the page (no mail server needed) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | empty | Real OTP e-mail (also run `npm install nodemailer`) |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | empty | Real payments; checkout switches to Razorpay automatically |
| `TRUST_PROXY` | `false` | Set `true` behind a reverse proxy (Nginx, Render, Railway) |
| `CORS_ORIGINS` | empty | Extra web addresses allowed to call the API |

To change the textbook catalog, edit the block between `CATALOG-START` and `CATALOG-END` in `script.js`, raise `BOOKS_VERSION`, and restart the server.

## API (all under `/api`)

```
POST /auth/register · /auth/login · /auth/logout     GET /auth/me        PATCH /users/me
POST /auth/forgot · /auth/verify-otp · /auth/reset-password
GET  /books   POST /books   DELETE /books/:id
GET  /listings?q=&category=&type=&max=&branch=&sem=&book=&sort=     GET /listings/:id
POST /listings   PATCH /listings/:id {status}   DELETE /listings/:id     GET /recommendations
GET  /chats   POST /chats {listingId}   GET /chats/:id   GET /chats/:id/messages?after=   POST /chats/:id/messages
POST /orders   GET /orders?role=buy|sell   POST /orders/:id/confirm   POST /payments/razorpay/order
GET  /reviews?seller=   POST /reviews   DELETE /reviews/:id
GET  /dashboard   GET /config   GET /health
```

## Putting it online

This is not a static site, so GitHub Pages cannot host it. Use a host that runs Node.js and has a persistent disk, such as Render, Railway or a VPS. Set `NODE_ENV=production`, `HOST=0.0.0.0` and `TRUST_PROXY=true` (behind a proxy), and serve over HTTPS. Configure SMTP first, because production never shows OTPs on screen.

## Limits

- Demo payment methods charge nothing. Use Razorpay mode for real money.
- Rate limits and chat polling are per-process, which suits a single server.
- SQLite suits a campus-size app.
