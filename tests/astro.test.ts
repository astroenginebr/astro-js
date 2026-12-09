import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { Astro } from '../src/astro';
import { envelope, EMBED_PROTOCOL } from '../src/embed-protocol';

const clientSecret = 'chs_0123456789ABCDEF_secret_abcdefghijklmnopqrstuvwxyz012345';
const astroOrigin = 'https://js.astro.test';

type Listener = (event: { data: unknown; origin: string; source: unknown }) => void;

/** Janela e DOM mínimos para o SDK: um contêiner, um iframe e o `postMessage` dos dois lados. */
function fakeBrowser() {
    const listeners = new Set<Listener>();
    const toFrame: { data: unknown; targetOrigin: string }[] = [];
    const assigned: string[] = [];
    const frameWindow = {
        postMessage: (data: unknown, targetOrigin: string) => toFrame.push({ data, targetOrigin }),
    };
    const iframe = {
        title: '',
        allow: '',
        src: '',
        style: { cssText: '', height: '' },
        contentWindow: frameWindow,
        removed: false,
        setAttribute() {},
        remove() {
            this.removed = true;
        },
    };
    const container = {
        children: [] as unknown[],
        appendChild: (child: unknown) => container.children.push(child),
    };
    Object.assign(globalThis, {
        window: {
            location: {
                origin: 'https://app.example.test',
                assign: (url: string) => assigned.push(url),
            },
            addEventListener: (_type: string, listener: Listener) => listeners.add(listener),
            removeEventListener: (_type: string, listener: Listener) => listeners.delete(listener),
            setTimeout: (callback: () => void, delay: number) => setTimeout(callback, delay),
            clearTimeout: (timer: ReturnType<typeof setTimeout>) => clearTimeout(timer),
        },
        document: {
            querySelector: (selector: string) => (selector === '#pagamento' ? container : null),
            createElement: () => iframe,
        },
    });
    const fromFrame = (message: unknown, options: { origin?: string; source?: unknown } = {}) => {
        const frameId = new URL(iframe.src).searchParams.get('frame') ?? '';
        for (const listener of listeners)
            listener({
                data: envelope(frameId, message),
                origin: options.origin ?? astroOrigin,
                source: options.source ?? frameWindow,
            });
    };
    return { iframe, container, toFrame, assigned, fromFrame, listeners };
}

describe('astro.js', () => {
    let browser: ReturnType<typeof fakeBrowser>;
    beforeEach(() => {
        browser = fakeBrowser();
    });

    it('mounts an iframe with the secret only in the fragment', () => {
        Astro({ baseUrl: astroOrigin })
            .checkout({ clientSecret, appearance: { variables: { colorPrimary: '#6048ee' } } })
            .mount('#pagamento');
        const url = new URL(browser.iframe.src);
        assert.equal(url.origin, astroOrigin);
        assert.equal(url.pathname, '/embed/chs_0123456789ABCDEF');
        assert.equal(url.searchParams.get('mode'), 'checkout');
        assert.equal(url.searchParams.get('parent'), 'https://app.example.test');
        assert.equal(url.search.includes('secret'), false);
        const fragment = new URLSearchParams(url.hash.slice(1));
        assert.equal(fragment.get('secret'), clientSecret);
        assert.ok(fragment.get('appearance'));
        assert.equal(browser.container.children.length, 1);
    });

    it('refuses an invalid client secret and insecure base URLs', () => {
        assert.throws(() =>
            Astro({ baseUrl: astroOrigin }).checkout({ clientSecret: 'sk_live_x' }),
        );
        assert.throws(() => Astro({ baseUrl: 'http://js.astro.test' }));
        assert.doesNotThrow(() => Astro({ baseUrl: 'http://localhost:3002' }));
    });

    it('resizes, reports events and ignores messages from anyone else', () => {
        const element = Astro({ baseUrl: astroOrigin })
            .checkout({ clientSecret })
            .mount('#pagamento');
        const seen: string[] = [];
        element
            .on('ready', () => seen.push('ready'))
            .on('change', ({ paymentMethod }) => seen.push(`change:${String(paymentMethod)}`))
            .on('success', (payment) => seen.push(`success:${String(payment.paymentId)}`))
            .on('pending', () => seen.push('pending'));
        browser.fromFrame({ type: 'resize', height: 640 }, { origin: 'https://evil.test' });
        browser.fromFrame({ type: 'resize', height: 640 }, { source: {} });
        assert.equal(browser.iframe.style.height, '');
        browser.fromFrame({ type: 'ready' });
        browser.fromFrame({ type: 'resize', height: 640 });
        browser.fromFrame({ type: 'change', paymentMethod: 'pix' });
        browser.fromFrame({
            type: 'status',
            status: 'approved',
            paymentMethod: 'card',
            paymentId: 'pay_1',
            orderId: 'ord_1',
            failureCode: null,
        });
        assert.equal(browser.iframe.style.height, '640px');
        assert.deepEqual(seen, ['ready', 'change:pix', 'success:pay_1']);
    });

    it('takes the app window to the gateway unless the SaaS handles the redirect', () => {
        const element = Astro({ baseUrl: astroOrigin })
            .checkout({ clientSecret })
            .mount('#pagamento');
        browser.fromFrame({ type: 'redirect', url: 'https://www.paypal.com/checkoutnow?token=1' });
        browser.fromFrame({ type: 'redirect', url: 'javascript:alert(1)' });
        assert.deepEqual(browser.assigned, ['https://www.paypal.com/checkoutnow?token=1']);
        element.on('redirect', (event) => event.preventDefault());
        browser.fromFrame({ type: 'redirect', url: 'https://www.paypal.com/other' });
        assert.equal(browser.assigned.length, 1);
    });

    it('confirms through the iframe once it is ready', async () => {
        const element = Astro({ baseUrl: astroOrigin })
            .payment({ clientSecret })
            .mount('#pagamento');
        assert.equal(new URL(browser.iframe.src).searchParams.get('mode'), 'payment');
        const confirming = element.confirm();
        // Antes do `ready`, o pedido fica na fila.
        assert.equal(browser.toFrame.length, 0);
        browser.fromFrame({ type: 'ready' });
        assert.equal(browser.toFrame.length, 1);
        const sent = browser.toFrame[0] as {
            data: { protocol: string; message: { type: string; requestId: string } };
            targetOrigin: string;
        };
        assert.equal(sent.targetOrigin, astroOrigin);
        assert.equal(sent.data.protocol, EMBED_PROTOCOL);
        assert.equal(sent.data.message.type, 'confirm');
        browser.fromFrame({
            type: 'confirm_result',
            requestId: sent.data.message.requestId,
            outcome: {
                ok: true,
                status: 'pending',
                paymentMethod: 'pix',
                paymentId: 'pay_2',
                orderId: 'ord_2',
                failureCode: null,
            },
        });
        assert.deepEqual(await confirming, {
            ok: true,
            status: 'pending',
            paymentMethod: 'pix',
            paymentId: 'pay_2',
            orderId: 'ord_2',
            failureCode: null,
        });
        element.unmount();
        assert.equal(browser.iframe.removed, true);
        assert.equal(browser.listeners.size, 0);
    });

    it('calls the session API with the client secret in headless mode', async () => {
        const calls: { url: string; authorization: string | undefined; method: string }[] = [];
        Object.assign(globalThis, {
            fetch: (url: URL, init: RequestInit) => {
                calls.push({
                    url: url.toString(),
                    authorization: (init.headers as Record<string, string>).authorization,
                    method: init.method ?? 'GET',
                });
                return Promise.resolve(
                    new Response(
                        JSON.stringify({ data: { orderId: 'ord_3', status: 'awaiting_payment' } }),
                        {
                            status: 200,
                        },
                    ),
                );
            },
        });
        const session = Astro({ baseUrl: astroOrigin }).session(clientSecret);
        assert.equal(session.id, 'chs_0123456789ABCDEF');
        assert.deepEqual(await session.confirm(), { orderId: 'ord_3', status: 'awaiting_payment' });
        assert.deepEqual(calls, [
            {
                url: `${astroOrigin}/public/v1/checkout-sessions/chs_0123456789ABCDEF/confirm`,
                authorization: `Bearer ${clientSecret}`,
                method: 'POST',
            },
        ]);
    });
});
