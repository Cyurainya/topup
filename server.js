import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import express from "express";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const port = Number(process.env.PORT || 3000);
const allowedAmounts = new Set([10, 20, 50, 100]);
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const gmpayBaseUrl = trimTrailingSlash(process.env.GMPAY_BASE_URL || "http://pay.tamgur.tech");

app.use(express.json({ limit: "128kb" }));
app.use(express.urlencoded({ extended: false }));
app.use(express.static(path.join(__dirname, "public")));

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

app.post("/api/create-order", async (req, res) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const amount = Number(req.body.amount);

    if (!emailPattern.test(email)) {
      return res.status(400).json({ message: "Please enter a valid NewAPI email." });
    }

    if (!allowedAmounts.has(amount)) {
      return res.status(400).json({ message: "Please choose 10, 20, 50, or 100 USDT." });
    }

    const pid = requireEnv("GMPAY_PID");
    const secretKey = requireEnv("GMPAY_SECRET_KEY");
    const orderId = createOrderId();
    const publicBaseUrl = getPublicBaseUrl(req);
    const notifyUrl = process.env.GMPAY_NOTIFY_URL || `${publicBaseUrl}/api/gmpay/notify`;
    const redirectUrl = process.env.GMPAY_REDIRECT_URL || `${publicBaseUrl}/pending.html`;

    const payload = {
      pid,
      order_id: orderId,
      currency: process.env.GMPAY_CURRENCY || "usd",
      token: process.env.GMPAY_TOKEN || "usdt",
      network: process.env.GMPAY_NETWORK || "tron",
      amount,
      notify_url: notifyUrl,
      redirect_url: redirectUrl,
      name: `NewAPI Topup - ${email} - ${amount} USDT`
    };
    payload.signature = signGmpay(payload, secretKey);

    const endpoint = `${gmpayBaseUrl}/payments/gmpay/v1/order/create-transaction`;
    const gmpayResponse = await postJson(endpoint, payload);
    const paymentUrl = extractPaymentUrl(gmpayResponse.body);

    if (!gmpayResponse.ok || !paymentUrl) {
      await appendJsonl("gmpay-errors.jsonl", {
        created_at: new Date().toISOString(),
        order_id: orderId,
        email,
        amount,
        http_status: gmpayResponse.status,
        response: gmpayResponse.body
      });

      return res.status(502).json({
        message: "GMPay did not return a payment URL.",
        orderId,
        details: gmpayResponse.body?.message || "Unexpected GMPay response."
      });
    }

    await appendJsonl("orders.jsonl", {
      created_at: new Date().toISOString(),
      order_id: orderId,
      email,
      amount,
      currency: payload.currency,
      token: payload.token,
      network: payload.network,
      payment_url: paymentUrl,
      gmpay_trade_id: gmpayResponse.body?.data?.trade_id || null,
      status: "created"
    });

    return res.json({ paymentUrl, orderId });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: error.message || "Failed to create order." });
  }
});

app.post("/api/gmpay/notify", async (req, res) => {
  const body = req.body || {};
  const signature = String(body.signature || "");
  const secretKey = process.env.GMPAY_SECRET_KEY;
  const signatureValid = secretKey ? signGmpay(body, secretKey) === signature : false;

  await appendJsonl("callbacks.jsonl", {
    received_at: new Date().toISOString(),
    signature_valid: signatureValid,
    body
  });

  res.type("text/plain").send("ok");
});

app.listen(port, () => {
  console.log(`utopup listening on http://localhost:${port}`);
});

function createOrderId() {
  const timestamp = new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14);
  const random = crypto.randomBytes(4).toString("hex").toUpperCase();
  return `UT${timestamp}${random}`.slice(0, 32);
}

function signGmpay(params, secretKey) {
  const pairs = Object.entries(params)
    .filter(([key, value]) => key !== "signature" && value !== "" && value !== null && value !== undefined)
    .sort(([left], [right]) => left.localeCompare(right, "en", { sensitivity: "variant" }))
    .map(([key, value]) => `${key}=${stringifySignValue(value)}`);

  return crypto.createHash("md5").update(`${pairs.join("&")}${secretKey}`).digest("hex");
}

function stringifySignValue(value) {
  if (typeof value === "object") {
    return JSON.stringify(value);
  }

  return String(value);
}

async function postJson(url, payload) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });

  const text = await response.text();
  let body = null;

  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { raw: text };
  }

  return { ok: response.ok, status: response.status, body };
}

function extractPaymentUrl(body) {
  return body?.data?.payment_url || body?.data?.paymentUrl || body?.payment_url || body?.paymentUrl || null;
}

function getPublicBaseUrl(req) {
  if (process.env.PUBLIC_BASE_URL) {
    return trimTrailingSlash(process.env.PUBLIC_BASE_URL);
  }

  const protocol = req.get("x-forwarded-proto") || req.protocol;
  const host = req.get("x-forwarded-host") || req.get("host");
  return `${protocol}://${host}`;
}

function trimTrailingSlash(value) {
  return String(value).replace(/\/+$/, "");
}

function requireEnv(name) {
  const value = process.env[name];

  if (!value) {
    throw new Error(`${name} is required.`);
  }

  return value;
}

async function appendJsonl(fileName, value) {
  const dataDir = path.join(__dirname, "data");
  await fs.mkdir(dataDir, { recursive: true });
  await fs.appendFile(path.join(dataDir, fileName), `${JSON.stringify(value)}\n`, "utf8");
}
