const form = document.querySelector("#topup-form");
const button = document.querySelector("#pay-button");
const message = document.querySelector("#message");

form.addEventListener("submit", async (event) => {
  event.preventDefault();

  const formData = new FormData(form);
  const account = String(formData.get("account") || "").trim();
  const amount = Number(formData.get("amount"));

  button.disabled = true;
  button.textContent = "Creating order...";
  message.textContent = "";
  message.className = "message";

  try {
    const response = await fetch("/api/create-order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ account, amount })
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.message || "Failed to create payment order.");
    }

    message.textContent = `Order ${data.orderId} created. Redirecting to GMPay...`;
    window.location.assign(data.paymentUrl);
  } catch (error) {
    message.textContent = error.message || "Something went wrong.";
    message.className = "message error";
    button.disabled = false;
    button.textContent = "USDT Pay";
  }
});
