# utopup

Small Express app for `topup.tamgur.tech`. It lets a user enter a Tamgur account, choose `10`, `20`, `50`, or `100` USDT, creates a GMPay order, then redirects the browser to the GMPay checkout.

## What this version does

- Creates GMPay orders through `POST /payments/gmpay/v1/order/create-transaction`.
- Uses `USDT` on `TRON/TRC20` by default.
- Sends `currency=usd`, so the selected top-up amount maps to the same USD number.
- Stores the Tamgur account in GMPay's supported `name` field, because the GMPay docs do not list a separate `remark` or `metadata` field for order creation.
- Shows a post-payment support template that users can send to `tamgurcyu@gmail.com` for manual review.
- Logs created orders to `data/orders.jsonl` and callbacks to `data/callbacks.jsonl` for manual admin review.
- Does not automatically recharge Tamgur balance.

## Setup

```bash
cd /Users/yanniscyu/Documents/work/utopup
npm install
cp .env.example .env
```

Node.js 12 or later is supported. On older servers, use `npm run start` instead of `node --watch`.

Edit `.env` and set:

```bash
GMPAY_PID=your_pid
GMPAY_SECRET_KEY=your_secret_key
PUBLIC_BASE_URL=https://topup.tamgur.tech
```

Run locally:

```bash
npm run dev
```

Open `http://localhost:3000`.

## Production notes

- Point `topup.tamgur.tech` to this Express app behind Nginx or a Node process manager.
- Keep `GMPAY_SECRET_KEY` server-side only. Never expose it in frontend code.
- `PUBLIC_BASE_URL` must be the public HTTPS origin so GMPay can call `/api/gmpay/notify`.
- The callback endpoint returns `ok` and only logs the payload. Admins should review `data/orders.jsonl`, `data/callbacks.jsonl`, and the GMPay dashboard before adding Tamgur credit.
