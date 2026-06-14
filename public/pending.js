const params = new URLSearchParams(window.location.search);
const template = document.querySelector("#support-template");
const copyButton = document.querySelector("#copy-template");

const account = params.get("account") || "";
const amount = params.get("amount") || "";
const orderId = params.get("orderId") || "";

template.textContent = `Tamgur account: ${account}
Top-up amount: ${amount} USDT
GMPay order ID: ${orderId}
Payment transaction/hash: 
Payment screenshot: attached

Please help review this payment and add Tamgur credit.`;

copyButton.addEventListener("click", async () => {
  await navigator.clipboard.writeText(template.textContent);
  copyButton.textContent = "Copied";
  window.setTimeout(() => {
    copyButton.textContent = "Copy";
  }, 1400);
});
