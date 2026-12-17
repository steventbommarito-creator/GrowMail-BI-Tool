# Adding the mail builder to your website

You need three things from GrowMail: your **embed code**, a **private API key**, and confirmation that your website and
checkout address are approved. Keep the private key on your server. Never put it in a web page, an app or an email.

## 1. Add the builder to a page
Paste the code GrowMail gives you. It looks like this:

```html
<div id="mail-builder"></div>
<script async src="https://tools.growmail.com/amp/embed.js"
  data-partner="pk_live_xxx" data-target="#mail-builder"></script>
```

It fills the width of its container. Add `data-height="900"` to change the height in pixels. If your site uses a Content
Security Policy, allow `https://tools.growmail.com` in `script-src` and `frame-src`. A newly approved website can take
up to 30 seconds to start working.

Optional: listen for progress. Types are `ready`, `step_changed` and `quote_created`.

```js
document.getElementById('mail-builder').addEventListener('mail-builder', (e) => console.log(e.detail.type));
```

## 2. Receive the order at checkout
The customer arrives at your checkout address with a one-time code: `https://you.com/checkout?handoff=ho_xxx`.
**From your server**, exchange it for the order:

```
POST https://tools.growmail.com/amp/api/v1/handoffs/ho_xxx/claim
Authorization: Bearer sk_live_xxx
```
```json
{
  "id": "6855c3fd-20ec-4dbb-9195-a0bc17c768af",
  "order_number": "GM-10001",
  "campaign_name": "Spring Roof Special",
  "status": "handed_off",
  "currency": "USD",
  "customer_total_cents": 354057,
  "wholesale_due_cents": 278954,
  "portions": [
    { "product": "LDP", "product_name": "Discount Zone", "size": "8.375x5.5", "quantity": 10729,
      "in_home_week": "2027-02-21", "proof_deadline": "2027-01-19", "total_cents": 354057 }
  ]
}
```

Add one cart item using `campaign_name` and `customer_total_cents`, and save `id`. Always take the price from this response,
never from the web page. `wholesale_due_cents` is what you owe GrowMail, so don't show it to customers. Escape
`campaign_name` before displaying it, because the customer typed it. You can claim the same code again safely until it
expires, normally after 60 minutes.

## 3. Tell us it's paid
```
POST https://tools.growmail.com/amp/api/v1/orders/{id}/payment
Authorization: Bearer sk_live_xxx
Content-Type: application/json

{ "status": "paid", "amount_cents": 354057, "currency": "USD", "partner_order_id": "A-1001" }
```

Send your own order number as `partner_order_id`. Repeating the same request is safe. Check `status` in the answer:
- `customer_paid`: all set.
- `action_required`: we have the payment report, but something needs a person, such as a different amount or space that was
  taken first. `payment.problem` says which. Production waits until it's resolved.

Send `"status": "failed"` if the payment didn't go through. The order stays open.

## Check an order
`GET https://tools.growmail.com/amp/api/v1/orders/{id}` with the same key.

## Errors
Errors look like `{ "error": "..." }`. `401` bad key, `404` not yours or not found, `409` already paid another way,
`410` expired, so send the customer back to the builder, `429` slow down. The limit is 120 requests a minute per key.
