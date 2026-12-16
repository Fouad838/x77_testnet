// X77 - approve / complete / reward in one endpoint
// Env vars in Vercel: PI_API_KEY, APP_WALLET_SECRET, KV_REST_API_URL, KV_REST_API_TOKEN
// Optional: PI_SANDBOX (default true), REWARD_AMOUNT (0.1), REWARD_MAX_TOTAL (50), REWARD_ENABLED

const PI = "https://api.minepi.com/v2";
const HORIZON = { testnet: "https://api.testnet.minepi.com", mainnet: "https://api.mainnet.minepi.com" };
const PASSPHRASE = { testnet: "Pi Testnet", mainnet: "Pi Network" };

const TIERS = { support_1: 1, support_3: 3, support_5: 5 };

function isSandbox() {
  return String(process.env.PI_SANDBOX || "true").toLowerCase() !== "false";
}
function apiKey() {
  const k = process.env.PI_API_KEY;
  if (!k) throw new Error("PI_API_KEY not set");
  return k;
}
function piHeaders() {
  return { Authorization: `Key ${apiKey()}`, "Content-Type": "application/json" };
}
async function piGet(path) {
  const r = await fetch(PI + path, { headers: piHeaders() });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, body: j };
}
async function piPost(path, body) {
  const r = await fetch(PI + path, { method: "POST", headers: piHeaders(), body: JSON.stringify(body || {}) });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, body: j };
}

async function handleApprove(res, body) {
  const paymentId = body.paymentId;
  if (!paymentId) return res.status(400).json({ error: "missing paymentId" });

  const p = await piGet("/payments/" + paymentId);
  if (!p.ok) return res.status(p.status).json({ error: "payment not found" });

  const amount = Number(p.body.amount);
  const tier = (p.body.metadata || {}).tier;

  if (!tier || !(tier in TIERS)) return res.status(400).json({ error: "unknown tier" });
  if (Number(TIERS[tier]) !== amount) return res.status(400).json({ error: "amount mismatch" });

  const r = await piPost("/payments/" + paymentId + "/approve", {});
  return res.status(r.ok ? 200 : r.status).json(r.body);
}

async function handleComplete(res, body) {
  const paymentId = body.paymentId;
  const txid = body.txid;
  if (!paymentId || !txid) return res.status(400).json({ error: "missing data" });
  const r = await piPost("/payments/" + paymentId + "/complete", { txid: txid });
  return res.status(r.ok ? 200 : r.status).json(r.body);
}

async function handleReward(res, body) {
  if (String(process.env.REWARD_ENABLED || "true").toLowerCase() === "false")
    return res.status(403).json({ error: "rewards disabled" });
  if (!isSandbox())
    return res.status(403).json({ error: "rewards on Testnet only" });

  let kv = null;
  try { kv = require("@vercel/kv").kv; } catch (e) { kv = null; }
  if (!kv || !process.env.KV_REST_API_URL)
    return res.status(503).json({ error: "KV not configured" });
  if (!process.env.APP_WALLET_SECRET)
    return res.status(503).json({ error: "APP_WALLET_SECRET not set" });

  const AMOUNT = String(process.env.REWARD_AMOUNT || "0.1");
  const MAX_TOTAL = Number(process.env.REWARD_MAX_TOTAL || "50");

  const accessToken = body.accessToken;
  if (!accessToken) return res.status(400).json({ error: "missing token" });

  const me = await fetch(PI + "/me", { headers: { Authorization: "Bearer " + accessToken } });
  if (!me.ok) return res.status(401).json({ error: "bad token" });
  const meBody = await me.json();
  const uid = meBody.uid;
  if (!uid) return res.status(401).json({ error: "no uid" });

  const key = "x77:reward:" + uid;
  if (await kv.get(key)) return res.status(429).json({ error: "already rewarded" });

  const used = Number((await kv.get("x77:reward:total")) || 0);
  if (used >= MAX_TOTAL) return res.status(429).json({ error: "reward cap reached" });

  const cr = await piPost("/payments", {
    payment: { amount: Number(AMOUNT), memo: "X77 test reward", metadata: { type: "reward", uid: uid }, uid: uid },
  });
  if (!cr.ok) return res.status(cr.status).json(cr.body || { error: "create failed" });

  const pay = cr.body;
  if (!pay.identifier || !pay.to_address) return res.status(502).json({ error: "bad payment response" });

  const Stellar = require("@stellar/stellar-sdk");
  const net = isSandbox() ? "testnet" : "mainnet";
  const server = new Stellar.Horizon.Server(HORIZON[net]);
  const kp = Stellar.Keypair.fromSecret(process.env.APP_WALLET_SECRET);
  const acc = await server.loadAccount(kp.publicKey());
  const fee = await server.fetchBaseFee();
  const tx = new Stellar.TransactionBuilder(acc, { fee: String(fee), networkPassphrase: PASSPHRASE[net] })
    .addOperation(Stellar.Operation.payment({
      destination: pay.to_address,
      asset: Stellar.Asset.native(),
      amount: AMOUNT,
    }))
    .addMemo(Stellar.Memo.text(String(pay.identifier).slice(0, 28)))
    .setTimeout(180)
    .build();
  tx.sign(kp);
  const result = await server.submitTransaction(tx);

  await piPost("/payments/" + pay.identifier + "/complete", { txid: result.hash });
  await kv.set(key, result.hash);
  await kv.incr("x77:reward:total");

  return res.status(200).json({ ok: true, txid: result.hash });
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "method" });
  try {
    const body = req.body || {};
    const action = body.action || (req.query && req.query.action);
    if (action === "approve") return await handleApprove(res, body);
    if (action === "complete") return await handleComplete(res, body);
    if (action === "reward") return await handleReward(res, body);
    return res.status(400).json({ error: "unknown action" });
  } catch (e) {
    return res.status(500).json({ error: String((e && e.message) || e) });
  }
};
