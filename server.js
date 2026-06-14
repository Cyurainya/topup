const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const https = require("https");
const path = require("path");
const dotenv = require("dotenv");
const express = require("express");

dotenv.config();

const app = express();
const port = Number(process.env.PORT || 3000);
const allowedAmounts = new Set([10, 20, 50, 100]);
const accountPattern = /^[A-Za-z0-9._@+-]{2,80}$/;
const gmpayBaseUrl = trimTrailingSlash(process.env.GMPAY_BASE_URL || "http://pay.tamgur.tech");

app.use(express.json({ limit: "128kb" }));
app.use(express.urlencoded({ extended: false }));
app.use(express.static(path.join(__dirname, "public")));

app.get("/health", function (_req, res) {
  res.json({ ok: true });
});

app.post("/api/create-order", async function (req, res) {
  try {
    const account = String(req.body.account || req.body.email || "").trim();
    const amount = Number(req.body.amount);

    if (!accountPattern.test(account)) {
      return res.status(400).json({ message: "Please enter a valid Tamgur account." });
    }

    if (!allowedAmounts.has(amount)) {
      return res.status(400).json({ message: "Please choose 10, 20, 50, or 100 USDT." });
    }

    const pid = requireEnv("GMPAY_PID");
    const secretKey = requireEnv("GMPAY_SECRET_KEY");
    const orderId = createOrderId();
    const publicBaseUrl = getPublicBaseUrl(req);
    const notifyUrl = process.env.GMPAY_NOTIFY_URL || publicBaseUrl + "/api/gmpay/notify";
    const redirectUrl = process.env.GMPAY_REDIRECT_URL || buildPendingUrl(publicBaseUrl, {
      account: account,
      amount: amount,
      orderId: orderId
    });

    const payload = {
      pid: pid,
      order_id: orderId,
      currency: process.env.GMPAY_CURRENCY || "usd",
      token: process.env.GMPAY_TOKEN || "usdt",
      network: process.env.GMPAY_NETWORK || "tron",
      amount: amount,
      notify_url: notifyUrl,
      redirect_url: redirectUrl,
      name: "Tamgur Topup - " + account + " - " + amount + " USDT"
    };
    payload.signature = signGmpay(payload, secretKey);

    const endpoint = gmpayBaseUrl + "/payments/gmpay/v1/order/create-transaction";
    const gmpayResponse = await postJson(endpoint, payload);
    const paymentUrl = extractPaymentUrl(gmpayResponse.body);

    if (!gmpayResponse.ok || !paymentUrl) {
      await appendJsonl("gmpay-errors.jsonl", {
        created_at: new Date().toISOString(),
        order_id: orderId,
        account: account,
        amount: amount,
        http_status: gmpayResponse.status,
        response: gmpayResponse.body
      });

      return res.status(502).json({
        message: "GMPay did not return a payment URL.",
        orderId: orderId,
        details: getMessage(gmpayResponse.body) || "Unexpected GMPay response."
      });
    }

    await appendJsonl("orders.jsonl", {
      created_at: new Date().toISOString(),
      order_id: orderId,
      account: account,
      amount: amount,
      currency: payload.currency,
      token: payload.token,
      network: payload.network,
      payment_url: paymentUrl,
      gmpay_trade_id: getTradeId(gmpayResponse.body),
      status: "created"
    });

    return res.json({ paymentUrl: paymentUrl, orderId: orderId });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: error.message || "Failed to create order." });
  }
});

app.post("/api/gmpay/notify", async function (req, res) {
  const body = req.body || {};
  const signature = String(body.signature || "");
  const secretKey = process.env.GMPAY_SECRET_KEY;
  const signatureValid = secretKey ? signGmpay(body, secretKey) === signature : false;

  await appendJsonl("callbacks.jsonl", {
    received_at: new Date().toISOString(),
    signature_valid: signatureValid,
    body: body
  });

  res.type("text/plain").send("ok");
});

app.listen(port, function () {
  console.log("utopup listening on http://localhost:" + port);
});

function createOrderId() {
  const timestamp = new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14);
  const random = crypto.randomBytes(4).toString("hex").toUpperCase();
  return ("UT" + timestamp + random).slice(0, 32);
}

function signGmpay(params, secretKey) {
  const pairs = Object.entries(params)
    .filter(function (entry) {
      const key = entry[0];
      const value = entry[1];
      return key !== "signature" && value !== "" && value !== null && value !== undefined;
    })
    .sort(function (left, right) {
      return left[0].localeCompare(right[0], "en", { sensitivity: "variant" });
    })
    .map(function (entry) {
      return entry[0] + "=" + stringifySignValue(entry[1]);
    });

  return crypto.createHash("md5").update(pairs.join("&") + secretKey).digest("hex");
}

function stringifySignValue(value) {
  if (typeof value === "object") {
    return JSON.stringify(value);
  }

  return String(value);
}

function postJson(url, payload) {
  return new Promise(function (resolve, reject) {
    const parsedUrl = new URL(url);
    const body = JSON.stringify(payload);
    const transport = parsedUrl.protocol === "https:" ? https : http;
    const request = transport.request({
      protocol: parsedUrl.protocol,
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || undefined,
      path: parsedUrl.pathname + parsedUrl.search,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body)
      }
    }, function (response) {
      let responseText = "";

      response.setEncoding("utf8");
      response.on("data", function (chunk) {
        responseText += chunk;
      });
      response.on("end", function () {
        let responseBody = null;

        try {
          responseBody = responseText ? JSON.parse(responseText) : null;
        } catch (_error) {
          responseBody = { raw: responseText };
        }

        resolve({
          ok: response.statusCode >= 200 && response.statusCode < 300,
          status: response.statusCode,
          body: responseBody
        });
      });
    });

    request.on("error", reject);
    request.write(body);
    request.end();
  });
}

function extractPaymentUrl(body) {
  if (!body) {
    return null;
  }

  if (body.data && body.data.payment_url) {
    return body.data.payment_url;
  }

  if (body.data && body.data.paymentUrl) {
    return body.data.paymentUrl;
  }

  return body.payment_url || body.paymentUrl || null;
}

function getMessage(body) {
  return body && body.message;
}

function getTradeId(body) {
  return body && body.data && body.data.trade_id ? body.data.trade_id : null;
}

function getPublicBaseUrl(req) {
  if (process.env.PUBLIC_BASE_URL) {
    return trimTrailingSlash(process.env.PUBLIC_BASE_URL);
  }

  const protocol = req.get("x-forwarded-proto") || req.protocol;
  const host = req.get("x-forwarded-host") || req.get("host");
  return protocol + "://" + host;
}

function buildPendingUrl(publicBaseUrl, params) {
  const url = new URL("/pending.html", trimTrailingSlash(publicBaseUrl) + "/");

  Object.entries(params).forEach(function (entry) {
    url.searchParams.set(entry[0], String(entry[1]));
  });

  return url.toString();
}

function trimTrailingSlash(value) {
  return String(value).replace(/\/+$/, "");
}

function requireEnv(name) {
  const value = process.env[name];

  if (!value) {
    throw new Error(name + " is required.");
  }

  return value;
}

function appendJsonl(fileName, value) {
  return new Promise(function (resolve, reject) {
    const dataDir = path.join(__dirname, "data");

    fs.mkdir(dataDir, { recursive: true }, function (mkdirError) {
      if (mkdirError) {
        reject(mkdirError);
        return;
      }

      fs.appendFile(path.join(dataDir, fileName), JSON.stringify(value) + "\n", "utf8", function (appendError) {
        if (appendError) {
          reject(appendError);
          return;
        }

        resolve();
      });
    });
  });
}
