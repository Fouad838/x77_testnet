/* X77 - payment + reward buttons (self-injecting).
   Needs: <script src="pay.js"></script> at the end of body, and /api/pi.js deployed. */
(function () {
  var SANDBOX = true; // true on Testnet, false on Mainnet
  var ENDPOINT = "/api/pi";
  var TIERS = [
    { id: "support_1", amount: 1, label: "ادعم التطبيق بـ 1 Pi" },
    { id: "support_3", amount: 3, label: "ادعم بـ 3 Pi" }
  ];
  var REWARD_LABEL = "استلم مكافأة تجريبية";

  function el(tag, cls, txt) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt) e.textContent = txt;
    return e;
  }

  function build() {
    var card = el("div", "card");
    card.id = "paybox";
    card.style.marginTop = "18px";

    var h = el("p", "c");
    h.style.margin = "0 0 10px";
    h.style.color = "var(--mut)";
    h.textContent = "الدعم والمكافأة";
    card.appendChild(h);

    var status = el("p", "c");
    status.id = "paystatus";
    status.style.minHeight = "22px";
    status.style.fontSize = "14px";
    status.style.color = "var(--mut)";
    status.style.margin = "8px 0 0";
    status.textContent = "";
    card.__status = status;

    TIERS.forEach(function (t) {
      var b = el("button", "", t.label);
      b.setAttribute("data-tier", t.id);
      b.onclick = function () { pay(t, status); };
      card.appendChild(b);
    });

    var r = el("button", "l", REWARD_LABEL);
    r.style.background = "var(--gold)";
    r.style.color = "#222";
    r.style.width = "auto";
    r.style.display = "inline-block";
    r.style.padding = "9px 16px";
    r.style.fontSize = "14px";
    r.style.margin = "6px 0 0";
    r.onclick = function () { reward(r, status); };
    card.appendChild(r);

    card.appendChild(status);
    document.body.appendChild(card);
  }

  function setStatus(node, msg, bad) {
    node.textContent = msg || "";
    node.style.color = bad ? "var(--bad)" : "var(--mut)";
  }

  function api(payload) {
    return fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    }).then(function (r) { return r.json().catch(function () { return {}; }); });
  }

  function pay(tier, status) {
    if (typeof Pi === "undefined" || !Pi.createPayment) {
      setStatus(status, "الدفع بيشتغل جوّه Pi Browser بس.", true);
      return;
    }
    setStatus(status, "جاري فتح الدفع...");
    Pi.createPayment(
      { amount: tier.amount, memo: "X77 support", metadata: { tier: tier.id } },
      {
        onReadyForServerApproval: function (paymentId) {
          api({ action: "approve", paymentId: paymentId })
            .then(function (r) {
              if (r && r.error) setStatus(status, "الموافقة فشلت: " + r.error, true);
            })
            .catch(function () { setStatus(status, "مشكلة في الاتصال بالسيرفر.", true); });
        },
        onReadyForServerCompletion: function (paymentId, txid) {
          api({ action: "complete", paymentId: paymentId, txid: txid })
            .then(function (r) {
              if (r && r.error) setStatus(status, "الإكمال فشل: " + r.error, true);
              else setStatus(status, "شكرًا لدعمك 💚 الدفع تم.");
            })
            .catch(function () { setStatus(status, "مشكلة في الاتصال بالسيرفر.", true); });
        },
        onCancel: function () { setStatus(status, "اتلغى الدفع."); },
        onError: function (e) { setStatus(status, "حصل خطأ: " + ((e && e.message) || e), true); }
      }
    );
  }

  function reward(btn, status) {
    if (typeof Pi === "undefined" || !Pi.authenticate) {
      setStatus(status, "المكافأة بتشتغل جوّه Pi Browser بس.", true);
      return;
    }
    btn.disabled = true;
    setStatus(status, "بنتحقق من حسابك...");
    Pi.authenticate(["username","payments","wallet_address"], function(){}).then(function(a){
      .then(function (auth) {
        setStatus(status, "جاري إرسال المكافأة...");
        return api({ action: "reward", accessToken: auth.accessToken });
      })
      .then(function (r) {
        if (r && r.ok) setStatus(status, "وصلتك المكافأة 🎉");
        else if (r && r.error === "already rewarded") setStatus(status, "خدت مكافأتك قبل كده 🙂");
        else setStatus(status, "المكافأة مش متاحة دلوقتي: " + ((r && r.error) || "خطأ"), true);
        btn.disabled = false;
      })
      .catch(function (e) {
        setStatus(status, "حصل خطأ: " + ((e && e.message) || e), true);
        btn.disabled = false;
      });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", build);
  } else {
    build();
  }
})();
