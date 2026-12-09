/**
 * Astro.js: checkout transparente no app do SaaS.
 *
 *   const astro = Astro();
 *   const checkout = astro.checkout({ clientSecret });   // página completa, em iframe do Astro
 *   checkout.on('success', (payment) => ...).mount('#pagamento');
 *
 *   const payment = astro.payment({ clientSecret });     // só as formas de pagamento
 *   payment.mount('#pagamento');
 *   const outcome = await payment.confirm();             // no botão do próprio SaaS
 *
 *   const session = astro.session(clientSecret);         // headless: API direto do navegador
 *
 * O `clientSecret` vem do servidor do SaaS (POST /developer/v1/checkout-sessions com
 * `uiMode: "embedded"` ou `"custom"`). A liberação de acesso continua pelo webhook
 * `payment.approved`: eventos do navegador servem para a interface.
 */

import {
    envelope,
    readEnvelope,
    sessionIdFromClientSecret,
    type ConfirmOutcome,
    type EmbedAppearance,
    type EmbedMode,
    type EmbedPaymentSummary,
    type FrameMessage,
    type ParentMessage,
} from './embed-protocol';

export type {
    ConfirmOutcome,
    EmbedAppearance as Appearance,
    EmbedPaymentSummary as PaymentSummary,
} from './embed-protocol';

export const ASTRO_JS_VERSION = '1.0.1';
const defaultBaseUrl = 'https://checkout.astroengine.com.br';

export interface AstroOptions {
    /** Onde ficam o `/embed` e a API pública. Padrão: a origem do `astro.js` carregado. */
    readonly baseUrl?: string;
}

export interface ElementOptions {
    readonly clientSecret: string;
    readonly appearance?: EmbedAppearance;
}

export interface ElementEvents {
    ready: () => void;
    /** Forma de pagamento escolhida (`card`, `pix`, `boleto`). */
    change: (detail: { paymentMethod: string | null }) => void;
    /** Qualquer mudança de situação do pagamento. */
    status: (payment: EmbedPaymentSummary) => void;
    /** Aprovado. Libere a interface; libere o acesso pelo webhook. */
    success: (payment: EmbedPaymentSummary) => void;
    /** Pix ou boleto emitido, aguardando o pagamento. */
    pending: (payment: EmbedPaymentSummary) => void;
    processing: (payment: EmbedPaymentSummary) => void;
    failed: (payment: EmbedPaymentSummary) => void;
    /** O comprador pediu para tentar de novo: crie outra sessão no servidor e monte de novo. */
    retry: () => void;
    /**
     * O pagamento continua fora da página (PayPal, 3DS). Por padrão o SDK leva a janela do app
     * até lá; chame `event.preventDefault()` para cuidar disso você mesmo.
     */
    redirect: (event: { url: string; preventDefault(): void }) => void;
    error: (error: { code: string; message: string }) => void;
}

type Handlers = { [K in keyof ElementEvents]: Set<ElementEvents[K]> };

export class AstroElement {
    #iframe: HTMLIFrameElement | undefined;
    #ready = false;
    #queue: ParentMessage[] = [];
    #pending = new Map<string, (outcome: ConfirmOutcome) => void>();
    readonly #handlers: Handlers = {
        ready: new Set(),
        change: new Set(),
        status: new Set(),
        success: new Set(),
        pending: new Set(),
        processing: new Set(),
        failed: new Set(),
        retry: new Set(),
        redirect: new Set(),
        error: new Set(),
    };
    readonly #frameId = randomId();
    readonly #sessionId: string;
    readonly #listener = (event: MessageEvent) => this.#receive(event);

    public constructor(
        private readonly baseUrl: string,
        private readonly mode: EmbedMode,
        private readonly options: ElementOptions,
    ) {
        const sessionId = sessionIdFromClientSecret(options.clientSecret);
        if (sessionId === undefined)
            throw new Error(
                'Astro: clientSecret inválido. Crie a sessão no seu servidor com uiMode "embedded".',
            );
        this.#sessionId = sessionId;
    }

    /** Monta o checkout dentro do elemento (seletor CSS ou elemento). */
    public mount(target: string | HTMLElement): this {
        if (this.#iframe) throw new Error('Astro: este elemento já está montado.');
        const container =
            typeof target === 'string' ? document.querySelector<HTMLElement>(target) : target;
        if (!container) throw new Error(`Astro: elemento ${String(target)} não encontrado.`);
        const iframe = document.createElement('iframe');
        iframe.title = this.mode === 'payment' ? 'Pagamento' : 'Checkout';
        iframe.allow = 'payment *; publickey-credentials-get *; clipboard-write';
        iframe.setAttribute('scrolling', 'no');
        iframe.style.cssText =
            'display:block;width:100%;min-width:100%;height:0;border:0;overflow:hidden;background:transparent;color-scheme:normal';
        iframe.src = this.#frameUrl();
        window.addEventListener('message', this.#listener);
        container.appendChild(iframe);
        this.#iframe = iframe;
        return this;
    }

    public unmount() {
        window.removeEventListener('message', this.#listener);
        this.#iframe?.remove();
        this.#iframe = undefined;
        this.#ready = false;
        this.#queue = [];
        for (const resolve of this.#pending.values())
            resolve({
                ok: false,
                code: 'UNMOUNTED',
                message: 'O checkout foi removido da página.',
            });
        this.#pending.clear();
    }

    public on<K extends keyof ElementEvents>(event: K, handler: ElementEvents[K]): this {
        this.#handlers[event].add(handler);
        return this;
    }

    public off<K extends keyof ElementEvents>(event: K, handler: ElementEvents[K]): this {
        this.#handlers[event].delete(handler);
        return this;
    }

    /** Troca a aparência sem recarregar o checkout. */
    public update(options: { appearance: EmbedAppearance }) {
        this.#send({ type: 'appearance', appearance: options.appearance });
    }

    /**
     * Finaliza o pagamento (no modo `payment`, chame no botão do seu app). Resolve com a situação
     * inicial: `approved`, `pending` (Pix/boleto emitido), `processing` ou `failed`, ou com
     * `ok: false` e o motivo (dados do cartão incompletos, por exemplo).
     */
    public confirm(): Promise<ConfirmOutcome> {
        if (!this.#iframe) return Promise.reject(new Error('Astro: monte o elemento antes.'));
        const requestId = randomId();
        return new Promise<ConfirmOutcome>((resolve) => {
            const timer = window.setTimeout(() => {
                this.#pending.delete(requestId);
                resolve({
                    ok: false,
                    code: 'TIMEOUT',
                    message:
                        'O pagamento demorou para responder. Confira a situação antes de tentar de novo.',
                });
            }, 120_000);
            this.#pending.set(requestId, (outcome) => {
                window.clearTimeout(timer);
                resolve(outcome);
            });
            this.#send({ type: 'confirm', requestId });
        });
    }

    #frameUrl() {
        const url = new URL(`/embed/${this.#sessionId}`, this.baseUrl);
        url.searchParams.set('mode', this.mode);
        url.searchParams.set('frame', this.#frameId);
        url.searchParams.set('parent', window.location.origin);
        const fragment = new URLSearchParams({ secret: this.options.clientSecret });
        if (this.options.appearance)
            fragment.set('appearance', encodeAppearance(this.options.appearance));
        url.hash = fragment.toString();
        return url.toString();
    }

    #send(message: ParentMessage) {
        if (!this.#ready || !this.#iframe?.contentWindow) {
            this.#queue.push(message);
            return;
        }
        this.#iframe.contentWindow.postMessage(
            envelope(this.#frameId, message),
            new URL(this.baseUrl).origin,
        );
    }

    #receive(event: MessageEvent) {
        const iframe = this.#iframe;
        if (!iframe || event.source !== iframe.contentWindow) return;
        if (event.origin !== new URL(this.baseUrl).origin) return;
        const message = readEnvelope<FrameMessage>(event.data, this.#frameId);
        if (!message) return;
        switch (message.type) {
            case 'ready': {
                this.#ready = true;
                const queued = this.#queue;
                this.#queue = [];
                for (const item of queued) this.#send(item);
                this.#emit('ready');
                return;
            }
            case 'resize':
                if (Number.isFinite(message.height) && message.height >= 0)
                    iframe.style.height = `${String(Math.min(message.height, 20_000))}px`;
                return;
            case 'change':
                this.#emit('change', { paymentMethod: message.paymentMethod });
                return;
            case 'status': {
                const payment: EmbedPaymentSummary = {
                    status: message.status,
                    paymentMethod: message.paymentMethod,
                    paymentId: message.paymentId,
                    orderId: message.orderId,
                    failureCode: message.failureCode,
                };
                this.#emit('status', payment);
                const named = {
                    approved: 'success',
                    pending: 'pending',
                    processing: 'processing',
                    requires_action: 'processing',
                    failed: 'failed',
                } as const;
                this.#emit(named[payment.status], payment);
                return;
            }
            case 'retry':
                this.#emit('retry');
                return;
            case 'redirect': {
                if (!/^https:\/\//.test(message.url)) return;
                let prevented = false;
                this.#emit('redirect', {
                    url: message.url,
                    preventDefault: () => {
                        prevented = true;
                    },
                });
                if (!prevented) window.location.assign(message.url);
                return;
            }
            case 'error':
                this.#emit('error', { code: message.code, message: message.message });
                if (this.#handlers.error.size === 0)
                    console.error(`Astro: ${message.message} (${message.code})`);
                return;
            case 'confirm_result': {
                const resolve = this.#pending.get(message.requestId);
                this.#pending.delete(message.requestId);
                resolve?.(message.outcome);
                return;
            }
        }
    }

    #emit<K extends keyof ElementEvents>(event: K, ...args: Parameters<ElementEvents[K]>) {
        for (const handler of this.#handlers[event])
            try {
                (handler as (...values: Parameters<ElementEvents[K]>) => void)(...args);
            } catch (error) {
                console.error(error);
            }
    }
}

/**
 * Headless: o SaaS desenha a própria interface e chama a API da sessão direto do navegador. O
 * domínio do app precisa estar autorizado. Cartão: tokenize com o script do gateway usando
 * `paymentOptions[].cardTokenization.publicKey` e envie o resultado em `confirm({ card })`.
 */
export class AstroSession {
    readonly #sessionId: string;

    public constructor(
        private readonly baseUrl: string,
        private readonly clientSecret: string,
    ) {
        const sessionId = sessionIdFromClientSecret(clientSecret);
        if (sessionId === undefined)
            throw new Error(
                'Astro: clientSecret inválido. Crie a sessão no seu servidor com uiMode "custom".',
            );
        this.#sessionId = sessionId;
    }

    public get id() {
        return this.#sessionId;
    }

    /** Itens, totais, situação e se o comprador já foi informado. */
    public retrieve() {
        return this.#request<HeadlessSession>('GET', '');
    }

    /** Checkout publicado: formas de pagamento disponíveis, parcelas e chaves de tokenização. */
    public checkout() {
        return this.#request<HeadlessCheckout>('GET', '/checkout');
    }

    public updateCustomer(customer: {
        name: string;
        email: string;
        phone?: string;
        documentType?: 'cpf' | 'cnpj';
        documentNumber?: string;
    }) {
        return this.#request<HeadlessSession>('PUT', '/customer', customer);
    }

    public updateItems(items: { priceId: string; quantity: number; variantId?: string }[]) {
        return this.#request<HeadlessSession>('PUT', '/items', { items });
    }

    public applyCoupon(code: string) {
        return this.#request<HeadlessSession>('POST', '/apply-coupon', { code });
    }

    /** `optionId` vem de `checkout().manifest.paymentOptions` (ex.: `pay_pix`). */
    public selectPaymentMethod(optionId: string) {
        return this.#request<HeadlessSession>('POST', '/select-payment-method', { optionId });
    }

    /** Cria o pedido e a cobrança. Cartão tokenizado vai em `card`. */
    public confirm(input: { card?: HeadlessCardToken } = {}) {
        return this.#request<{ orderId: string; status: string }>('POST', '/confirm', input);
    }

    /** Situação atual com artefatos: QR e copia e cola do Pix, boleto, link de redirecionamento. */
    public result() {
        return this.#request<HeadlessResult>('GET', '/result');
    }

    /** Consulta até sair de `pending`/`processing` (ou até o tempo acabar). */
    public async waitForResult(options: { intervalMs?: number; timeoutMs?: number } = {}) {
        const deadline = Date.now() + (options.timeoutMs ?? 60_000);
        for (;;) {
            const current = await this.result();
            const status = current.payment?.status ?? current.status;
            if (!['awaiting_payment', 'pending', 'processing'].includes(status)) return current;
            if (Date.now() >= deadline) return current;
            await new Promise((resolve) => setTimeout(resolve, options.intervalMs ?? 3_000));
        }
    }

    async #request<T>(method: string, path: string, body?: unknown): Promise<T> {
        const response = await fetch(
            new URL(`/public/v1/checkout-sessions/${this.#sessionId}${path}`, this.baseUrl),
            {
                method,
                headers: {
                    accept: 'application/json',
                    authorization: `Bearer ${this.clientSecret}`,
                    ...(body === undefined ? {} : { 'content-type': 'application/json' }),
                },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            },
        );
        const payload = (await response.json().catch(() => ({}))) as {
            data?: T;
            code?: string;
            detail?: string;
        };
        if (!response.ok || payload.data === undefined)
            throw new AstroApiError(
                payload.detail ?? `Astro: a API respondeu ${String(response.status)}.`,
                response.status,
                payload.code,
            );
        return payload.data;
    }
}

export class AstroApiError extends Error {
    public constructor(
        message: string,
        public readonly status: number,
        public readonly code?: string,
    ) {
        super(message);
        this.name = 'AstroApiError';
    }
}

export interface HeadlessCardToken {
    token: string;
    installments: number;
    paymentMethodId: string;
    issuerId?: string;
    identification?: { type: string; number: string };
}

export interface HeadlessSession {
    id: string;
    status: string;
    currency: string;
    subtotalMinor: number;
    discountMinor: number;
    shippingMinor: number;
    totalMinor: number;
    selectedPaymentMethod: string | null;
    uiMode: 'hosted' | 'embedded' | 'custom';
    customerIdentified: boolean;
    expiresAt: string;
    items?: { priceId: string; name: string; quantity: string; totalMinor: number }[];
}

export interface HeadlessCheckout {
    manifest: {
        currency: string;
        environment: 'sandbox' | 'production';
        paymentOptions: {
            optionId: string;
            method: string;
            provider: string;
            clientIntegration: string;
            cardTokenization?: { provider: string; publicKey: string };
            requiredFields: string[];
            installments?: { minimum: number; maximum: number };
        }[];
    };
}

export interface HeadlessResult {
    status: string;
    order: { id: string; status: string; totalMinor: number; currency: string } | null;
    payment: {
        id: string | null;
        status: string;
        paymentMethod: string;
        failureCode: string | null;
        artifacts: {
            pix?: { copyPaste?: string; qrCodeBase64?: string; expiresAt?: string };
            boleto?: { barcode?: string; url?: string; expiresAt?: string };
            stripe?: { publishableKey?: string; clientSecret?: string };
            hostedCheckout?: { redirectUrl: string };
        };
    } | null;
}

export interface AstroClient {
    /** Checkout completo (resumo, dados, pagamento) em iframe. */
    checkout(options: ElementOptions): AstroElement;
    /** Só as formas de pagamento; finalize com `confirm()` no seu botão. */
    payment(options: ElementOptions): AstroElement;
    /** Headless: a API da sessão direto do navegador. */
    session(clientSecret: string): AstroSession;
    readonly version: string;
}

export function Astro(options: AstroOptions = {}): AstroClient {
    const baseUrl = normalizeBaseUrl(options.baseUrl ?? defaultBaseUrl);
    return {
        checkout: (element) => new AstroElement(baseUrl, 'checkout', element),
        payment: (element) => new AstroElement(baseUrl, 'payment', element),
        session: (clientSecret) => new AstroSession(baseUrl, clientSecret),
        version: ASTRO_JS_VERSION,
    };
}

function normalizeBaseUrl(value: string) {
    const url = new URL(value);
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local))
        throw new Error('Astro: baseUrl precisa usar HTTPS.');
    return url.origin;
}

function randomId() {
    const bytes = new Uint8Array(12);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function encodeAppearance(appearance: EmbedAppearance) {
    const json = JSON.stringify(appearance);
    const binary = Array.from(new TextEncoder().encode(json), (byte) =>
        String.fromCharCode(byte),
    ).join('');
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
