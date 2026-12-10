# @astroenginebr/js

> English · [Português](./README.pt-BR.md)

The official JavaScript and React SDK for [Astro Engine](https://astroengine.com.br) **transparent checkout**: the buyer pays inside your app without leaving the page.

- **Embedded checkout**: the full checkout (summary, coupon, buyer details and payment) inside a block of your app.
- **Payment element**: only the payment methods; you keep your own "pay" button.
- **Headless**: the checkout session API straight from the browser, to build your own UI.
- **React**: the `<AstroCheckout />` component.

Card data is typed into the gateway's secure form and never touches your server. Pix (Brazilian instant payment) and boleto are supported alongside cards.

## Installation

```bash
npm install @astroenginebr/js
```

Without a bundler, load the hosted script (same API, exposed as `window.Astro`):

```html
<script src="https://checkout.astroengine.com.br/v1/astro.js"></script>
```

## Before you start

1. In the Astro panel, open **Desenvolvedores → Domínios do app** (Developers → App domains) and authorize the exact origin of your app, for example `https://app.yourcompany.com`.
2. On **your server**, create a checkout session with your secret API key and `uiMode: "embedded"` (or `"custom"` for headless):

```bash
curl https://api.astroengine.com.br/developer/v1/checkout-sessions \
  -H "x-api-key: $ASTRO_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "checkout": "my-checkout", "items": [{ "priceId": "pri_...", "quantity": 1 }], "uiMode": "embedded", "externalReference": "user_123" }'
```

3. Send **only** `data.clientSecret` from the response to the browser. Never expose the API key, and never log the `clientSecret`.

## Embedded checkout

```ts
import { Astro } from '@astroenginebr/js';

const checkout = Astro().checkout({ clientSecret });
checkout
    .on('success', (payment) => showThankYou(payment.orderId))
    .on('pending', () => showWaitingForPix())
    .on('retry', () => createNewSessionAndMountAgain())
    .mount('#payment');

// Later, to remove it from the page:
checkout.unmount();
```

## React

```tsx
import { AstroCheckout } from '@astroenginebr/js/react';

export function Checkout({ clientSecret }: { clientSecret: string }) {
    return <AstroCheckout clientSecret={clientSecret} onSuccess={() => router.push('/thank-you')} />;
}
```

Payment element with your own button:

```tsx
import { useRef } from 'react';
import { AstroCheckout, type AstroElement } from '@astroenginebr/js/react';

export function Subscribe({ clientSecret }: { clientSecret: string }) {
    const payment = useRef<AstroElement>(null);
    return (
        <>
            <AstroCheckout mode="payment" clientSecret={clientSecret} elementRef={payment} />
            <button onClick={() => payment.current?.confirm()}>Subscribe</button>
        </>
    );
}
```

## Payment element

```ts
import { Astro } from '@astroenginebr/js';

const payment = Astro().payment({ clientSecret });
payment.mount('#payment');

subscribeButton.addEventListener('click', async () => {
    const outcome = await payment.confirm();
    if (!outcome.ok) return showError(outcome.message);
    if (outcome.status === 'approved') return showThankYou(outcome.orderId);
    // 'pending': Pix or boleto was issued and is shown inside the element
});
```

`confirm()` resolves with `{ ok: true, status, paymentMethod, paymentId, orderId, failureCode }` or `{ ok: false, code, message }`.

## Headless

```ts
import { Astro, AstroApiError } from '@astroenginebr/js';

const session = Astro().session(clientSecret);

try {
    const { manifest } = await session.checkout();
    await session.updateCustomer({ name: 'Ana Souza', email: 'ana@example.com' });
    await session.applyCoupon('WELCOME10');
    await session.selectPaymentMethod('pay_pix');
    await session.confirm();
    const result = await session.waitForResult({ timeoutMs: 60_000 });
} catch (error) {
    if (error instanceof AstroApiError) console.error(error.status, error.code, error.message);
}
```

Session methods: `retrieve()`, `checkout()`, `updateCustomer()`, `updateItems()`, `applyCoupon()`, `selectPaymentMethod()`, `confirm()`, `result()` and `waitForResult()`.

## Events

| Event | When |
| --- | --- |
| `ready` | The element finished loading. |
| `change` | The buyer picked a payment method (`card`, `pix`, `boleto`). |
| `status` | Any change in the payment status. |
| `success` | Payment approved. |
| `pending` | Pix or boleto issued, waiting for payment. |
| `processing` | The gateway is still processing. |
| `failed` | Payment declined or failed. |
| `retry` | The buyer asked to try again: create a new session on your server and mount again. |
| `redirect` | Payment continues outside the page (PayPal, 3DS). Call `event.preventDefault()` to handle navigation yourself. |
| `error` | The element could not load or the session is invalid. |

See the [transparent checkout documentation](https://astroengine.com.br/docs/desenvolvedores/checkout-transparente/) for details.

> **Grant access from the webhook.** Browser events are for the UI only. Release the plan or product from the signed `payment.approved` webhook on your server, matched by `externalReference`.

## Appearance

```ts
Astro().checkout({
    clientSecret,
    appearance: {
        variables: {
            colorPrimary: '#6048ee',
            colorBackground: '#ffffff',
            colorText: '#111111',
            colorTextMuted: '#6b7280',
            colorDanger: '#dc2626',
            borderRadius: '10px',
            fontFamily: 'Inter, sans-serif',
        },
    },
});
```

Change it after mounting with `element.update({ appearance })`.

## Content Security Policy

```text
script-src https://checkout.astroengine.com.br
frame-src https://checkout.astroengine.com.br
connect-src https://checkout.astroengine.com.br   (headless only)
```

## Links

- [Transparent checkout documentation](https://astroengine.com.br/docs/desenvolvedores/checkout-transparente/)
- [API reference](https://astroengine.com.br/docs/desenvolvedores/api/)
- [Webhooks](https://astroengine.com.br/docs/desenvolvedores/webhooks/)
- [Examples](https://github.com/astroenginebr/examples)

## License

[MIT](./LICENSE). The SDK is open source; the Astro Engine platform and the hosted checkout are not part of this package.
