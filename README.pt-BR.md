# @astroenginebr/js

> [English](./README.md) · Português

SDK oficial do [Astro Engine](https://astroengine.com.br) para **checkout transparente**: o comprador paga dentro do seu app, sem trocar de página.

- **Checkout embutido**: o checkout completo (resumo, cupom, dados e pagamento) num bloco do seu app.
- **Componente de pagamento**: só as formas de pagamento; o botão de finalizar é o seu.
- **Headless**: a API da sessão direto do navegador, para montar a sua própria interface.
- **React**: o componente `<AstroCheckout />`.

O cartão é digitado no formulário seguro do gateway e não passa pelo seu servidor.

## Instalação

```bash
npm install @astroenginebr/js
```

Sem bundler, use o script hospedado (mesma API, exposta em `window.Astro`):

```html
<script src="https://checkout.astroengine.com.br/v1/astro.js"></script>
```

## Antes de começar

1. Em **Desenvolvedores → Domínios do app**, autorize o endereço exato do seu app (ex.: `https://app.suaempresa.com`).
2. No **seu servidor**, crie a sessão com a chave secreta e `uiMode: "embedded"` (ou `"custom"` para headless):

```bash
curl https://api.astroengine.com.br/developer/v1/checkout-sessions \
  -H "x-api-key: $ASTRO_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "checkout": "meu-checkout", "items": [{ "priceId": "pri_...", "quantity": 1 }], "uiMode": "embedded", "externalReference": "user_123" }'
```

3. Entregue ao navegador **só** o `data.clientSecret` da resposta. Nunca exponha a chave da API e não registre o `clientSecret` em logs.

## Checkout embutido

```ts
import { Astro } from '@astroenginebr/js';

const checkout = Astro().checkout({ clientSecret });
checkout
    .on('success', (payment) => mostrarObrigado(payment.orderId))
    .on('pending', () => mostrarAguardandoPix())
    .on('retry', () => criarNovaSessaoEMontarDeNovo())
    .mount('#pagamento');
```

## React

```tsx
import { AstroCheckout } from '@astroenginebr/js/react';

<AstroCheckout clientSecret={clientSecret} onSuccess={() => router.push('/obrigado')} />;
```

Com o componente de pagamento e o seu próprio botão:

```tsx
const payment = useRef<AstroElement>(null);

<AstroCheckout mode="payment" clientSecret={clientSecret} elementRef={payment} />
<button onClick={() => payment.current?.confirm()}>Assinar</button>
```

## Componente de pagamento

```ts
const payment = Astro().payment({ clientSecret });
payment.mount('#pagamento');

botaoAssinar.addEventListener('click', async () => {
    const outcome = await payment.confirm();
    if (!outcome.ok) return mostrarErro(outcome.message);
    if (outcome.status === 'approved') return mostrarObrigado(outcome.orderId);
    // 'pending': Pix ou boleto emitido, aparece no próprio componente
});
```

## Headless

```ts
const session = Astro().session(clientSecret);
const { manifest } = await session.checkout();
await session.selectPaymentMethod('pay_pix');
await session.confirm();
const result = await session.waitForResult();
```

## Eventos

`ready`, `change`, `success`, `pending`, `failed`, `retry`, `redirect` e `error`. Veja a descrição de cada um na [documentação](https://astroengine.com.br/docs/desenvolvedores/checkout-transparente/).

> **Libere o acesso pelo webhook.** Os eventos do navegador servem para a interface. Quem libera o plano é o webhook `payment.approved` no seu servidor, com o `externalReference`.

## Aparência

```ts
Astro().checkout({
    clientSecret,
    appearance: { variables: { colorPrimary: '#6048ee', borderRadius: '10px', fontFamily: 'Inter, sans-serif' } },
});
```

## CSP

```text
script-src https://checkout.astroengine.com.br
frame-src https://checkout.astroengine.com.br
connect-src https://checkout.astroengine.com.br   (só no headless)
```

## Links

- [Documentação do checkout transparente](https://astroengine.com.br/docs/desenvolvedores/checkout-transparente/)
- [Referência da API](https://astroengine.com.br/docs/desenvolvedores/api/)
- [Exemplos](https://github.com/astroenginebr/examples)

## Licença

[MIT](./LICENSE). O SDK é público; a plataforma Astro Engine e o checkout hospedado não fazem parte deste pacote.
