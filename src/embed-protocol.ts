/**
 * Protocolo entre o SDK (`astro.js`, na página do SaaS) e o checkout embutido (iframe do Astro).
 * Todo envelope leva o protocolo e o `frameId` sorteado pelo SDK para aquele iframe; os dois lados
 * conferem também a origem e a janela de quem enviou. Este módulo não acessa DOM nem rede: é
 * usado pelo SDK (empacotado pelo esbuild) e pelo app do checkout.
 * Faz parte do SDK público (`@astroenginebr/js`, MIT): não importe nada do app aqui.
 */

export const EMBED_PROTOCOL = 'astro-embed@1';

export type EmbedMode = 'checkout' | 'payment';

/** Situação do pagamento vista pelo SaaS. O webhook continua sendo a fonte da verdade. */
export type EmbedPaymentStatus =
    'approved' | 'pending' | 'processing' | 'requires_action' | 'failed';

export interface EmbedPaymentSummary {
    readonly status: EmbedPaymentStatus;
    readonly paymentMethod: string | null;
    readonly paymentId: string | null;
    readonly orderId: string | null;
    readonly failureCode: string | null;
}

export type ConfirmOutcome =
    | ({ readonly ok: true } & EmbedPaymentSummary)
    | { readonly ok: false; readonly code: string; readonly message: string };

/** Iframe → SDK. */
export type FrameMessage =
    | { readonly type: 'ready' }
    | { readonly type: 'resize'; readonly height: number }
    | { readonly type: 'change'; readonly paymentMethod: string | null }
    | ({ readonly type: 'status' } & EmbedPaymentSummary)
    | { readonly type: 'redirect'; readonly url: string }
    | { readonly type: 'retry' }
    | { readonly type: 'error'; readonly code: string; readonly message: string }
    | {
          readonly type: 'confirm_result';
          readonly requestId: string;
          readonly outcome: ConfirmOutcome;
      };

/** SDK → iframe. */
export type ParentMessage =
    | { readonly type: 'confirm'; readonly requestId: string }
    | { readonly type: 'appearance'; readonly appearance: EmbedAppearance };

export interface EmbedEnvelope<T> {
    readonly protocol: typeof EMBED_PROTOCOL;
    readonly frameId: string;
    readonly message: T;
}

/** Variáveis de aparência aceitas; viram variáveis CSS do checkout. */
export interface EmbedAppearance {
    readonly variables?: {
        readonly colorPrimary?: string;
        readonly colorBackground?: string;
        readonly colorText?: string;
        readonly colorTextMuted?: string;
        readonly colorDanger?: string;
        readonly borderRadius?: string;
        readonly fontFamily?: string;
    };
}

const appearanceCssVariables: Record<
    keyof NonNullable<EmbedAppearance['variables']>,
    readonly string[]
> = {
    colorPrimary: ['--checkout-accent'],
    colorBackground: ['--checkout-bg', '--checkout-surface'],
    colorText: ['--checkout-text'],
    colorTextMuted: ['--checkout-muted-text'],
    colorDanger: ['--checkout-danger'],
    borderRadius: ['--checkout-radius', '--checkout-control-radius'],
    fontFamily: ['--checkout-font'],
};

/**
 * Converte a aparência em variáveis CSS, descartando o que não parece cor, medida ou fonte. Nada
 * com `;`, `{`, `}`, `url(` ou `\` passa: o valor vai para um atributo `style`.
 */
export function appearanceToCssVariables(appearance: unknown): Record<string, string> {
    const variables = record(record(appearance).variables);
    const result: Record<string, string> = {};
    for (const [key, cssNames] of Object.entries(appearanceCssVariables)) {
        const value = variables[key];
        if (typeof value !== 'string') continue;
        const clean = value.trim();
        if (!safeCssValue(key, clean)) continue;
        for (const name of cssNames) result[name] = clean;
    }
    return result;
}

function safeCssValue(key: string, value: string) {
    if (value.length === 0 || value.length > 120 || /[;{}\\<>]|url\(|expression/i.test(value))
        return false;
    if (key === 'borderRadius') return /^\d{1,3}(\.\d+)?(px|rem|em|%)$/.test(value);
    if (key === 'fontFamily') return /^[\w\s,'"-]+$/.test(value);
    return /^(#[0-9a-f]{3,8}|(rgb|rgba|hsl|hsla|oklch)\([\d\s.,%/-]+\)|[a-z]+)$/i.test(value);
}

/** Lê um envelope recebido por `postMessage`; qualquer coisa fora do formato é ignorada. */
export function readEnvelope<T extends { type: string }>(
    data: unknown,
    frameId: string,
): T | undefined {
    const envelope = record(data);
    if (envelope.protocol !== EMBED_PROTOCOL || envelope.frameId !== frameId) return undefined;
    const message = record(envelope.message);
    return typeof message.type === 'string' ? (message as unknown as T) : undefined;
}

export function envelope<T>(frameId: string, message: T): EmbedEnvelope<T> {
    return { protocol: EMBED_PROTOCOL, frameId, message };
}

/** `chs_<id>_secret_<aleatório>` → `chs_<id>`; o SDK monta a URL do iframe só com o id. */
export function sessionIdFromClientSecret(clientSecret: unknown): string | undefined {
    if (typeof clientSecret !== 'string') return undefined;
    const match = /^(chs_[A-Za-z0-9]{6,40})_secret_[A-Za-z0-9_-]{16,120}$/.exec(clientSecret);
    return match?.[1];
}

/** Situação pública do pagamento → o que o SaaS recebe nos eventos e no `confirm()`. */
export function embedPaymentStatus(status: string): EmbedPaymentStatus | undefined {
    if (status === 'approved' || status === 'partially_refunded' || status === 'refunded')
        return 'approved';
    if (status === 'awaiting_payment' || status === 'pending') return 'pending';
    if (status === 'processing') return 'processing';
    if (status === 'requires_action') return 'requires_action';
    if (status === 'failed' || status === 'canceled' || status === 'expired') return 'failed';
    return undefined;
}

/** Resultado público da sessão → resumo enviado ao SaaS. Sem pagamento ainda, nada a avisar. */
export function embedPaymentSummary(result: {
    readonly status: string;
    readonly order: { readonly id: string } | null;
    readonly payment: {
        readonly id: string | null;
        readonly status: string;
        readonly paymentMethod: string;
        readonly failureCode: string | null;
    } | null;
}): EmbedPaymentSummary | undefined {
    if (!result.payment) return undefined;
    const status = embedPaymentStatus(result.payment.status);
    if (!status) return undefined;
    return {
        status,
        paymentMethod: result.payment.paymentMethod,
        paymentId: result.payment.id,
        orderId: result.order?.id ?? null,
        failureCode: result.payment.failureCode,
    };
}

function record(value: unknown): Record<string, unknown> {
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}
