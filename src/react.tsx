/**
 * `@astroenginebr/js/react`: o checkout transparente como componente React.
 *
 *   <AstroCheckout clientSecret={clientSecret} onSuccess={() => router.push('/obrigado')} />
 *
 *   const payment = useRef<AstroElement>(null);
 *   <AstroCheckout mode="payment" clientSecret={clientSecret} elementRef={payment} />
 *   <button onClick={() => payment.current?.confirm()}>Assinar</button>
 */
import { type CSSProperties, type RefObject, useEffect, useRef } from 'react';

import {
    Astro,
    type AstroElement,
    type ElementEvents,
    type Appearance,
    type PaymentSummary,
} from './astro';

export interface AstroCheckoutProps {
    readonly clientSecret: string;
    /** `checkout` (padrão): página completa. `payment`: só as formas de pagamento. */
    readonly mode?: 'checkout' | 'payment';
    readonly appearance?: Appearance;
    /** Padrão: https://checkout.astroengine.com.br */
    readonly baseUrl?: string;
    /** Recebe o elemento montado, para chamar `confirm()` no modo `payment`. */
    readonly elementRef?: RefObject<AstroElement | null>;
    readonly className?: string;
    readonly style?: CSSProperties;
    readonly onReady?: () => void;
    readonly onChange?: (detail: { paymentMethod: string | null }) => void;
    readonly onSuccess?: (payment: PaymentSummary) => void;
    readonly onPending?: (payment: PaymentSummary) => void;
    readonly onFailed?: (payment: PaymentSummary) => void;
    readonly onRetry?: () => void;
    readonly onRedirect?: ElementEvents['redirect'];
    readonly onError?: ElementEvents['error'];
}

export function AstroCheckout(props: AstroCheckoutProps) {
    const { clientSecret, mode = 'checkout', baseUrl, appearance, elementRef } = props;
    const container = useRef<HTMLDivElement>(null);
    const element = useRef<AstroElement | null>(null);
    // Callbacks mais recentes sem remontar o iframe a cada renderização do app.
    const callbacks = useRef(props);
    useEffect(() => {
        callbacks.current = props;
    });

    useEffect(() => {
        const target = container.current;
        if (!target) return;
        const astro = Astro(baseUrl === undefined ? {} : { baseUrl });
        const options = { clientSecret, ...(appearance === undefined ? {} : { appearance }) };
        const mounted = (mode === 'payment' ? astro.payment(options) : astro.checkout(options))
            .on('ready', () => callbacks.current.onReady?.())
            .on('change', (detail) => callbacks.current.onChange?.(detail))
            .on('success', (payment) => callbacks.current.onSuccess?.(payment))
            .on('pending', (payment) => callbacks.current.onPending?.(payment))
            .on('failed', (payment) => callbacks.current.onFailed?.(payment))
            .on('retry', () => callbacks.current.onRetry?.())
            .on('redirect', (event) => callbacks.current.onRedirect?.(event))
            .on('error', (error) => callbacks.current.onError?.(error))
            .mount(target);
        element.current = mounted;
        if (elementRef) elementRef.current = mounted;
        return () => {
            mounted.unmount();
            element.current = null;
            if (elementRef) elementRef.current = null;
        };
        // A aparência inicial vai na montagem; mudanças seguem pelo efeito abaixo.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [baseUrl, clientSecret, elementRef, mode]);

    const appearanceKey = JSON.stringify(appearance ?? null);
    useEffect(() => {
        if (appearance) element.current?.update({ appearance });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [appearanceKey]);

    return <div ref={container} className={props.className} style={props.style} />;
}

export type { AstroElement, Appearance, PaymentSummary } from './astro';
