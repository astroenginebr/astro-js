import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    appearanceToCssVariables,
    EMBED_PROTOCOL,
    embedPaymentStatus,
    embedPaymentSummary,
    envelope,
    readEnvelope,
    sessionIdFromClientSecret,
} from '../src/embed-protocol';

describe('embedded checkout protocol', () => {
    it('extracts the session id only from a well-formed client secret', () => {
        assert.equal(
            sessionIdFromClientSecret('chs_0123456789ABCDEF_secret_abcdefghijklmnopqrstuvwxyz-_AB'),
            'chs_0123456789ABCDEF',
        );
        for (const value of [
            undefined,
            '',
            'chs_0123456789ABCDEF',
            'chs_0123456789ABCDEF_secret_short',
            'ord_0123456789ABCDEF_secret_abcdefghijklmnopqrstuvwxyz',
            'chs_0123456789ABCDEF_secret_abc def ghi jkl mno pqr',
        ])
            assert.equal(sessionIdFromClientSecret(value), undefined, String(value));
    });

    it('only reads envelopes of the same protocol and frame', () => {
        const message = { type: 'ready' };
        assert.deepEqual(readEnvelope(envelope('frame-1', message), 'frame-1'), message);
        assert.equal(readEnvelope(envelope('frame-2', message), 'frame-1'), undefined);
        assert.equal(
            readEnvelope({ protocol: 'other', frameId: 'frame-1', message }, 'frame-1'),
            undefined,
        );
        assert.equal(
            readEnvelope({ protocol: EMBED_PROTOCOL, frameId: 'frame-1' }, 'frame-1'),
            undefined,
        );
        assert.equal(readEnvelope('ready', 'frame-1'), undefined);
    });

    it('turns appearance into checkout CSS variables and drops anything unsafe', () => {
        assert.deepEqual(
            appearanceToCssVariables({
                variables: {
                    colorPrimary: '#6048ee',
                    colorText: 'rgb(20, 20, 20)',
                    borderRadius: '8px',
                    fontFamily: "Inter, 'Helvetica Neue', sans-serif",
                },
            }),
            {
                '--checkout-accent': '#6048ee',
                '--checkout-text': 'rgb(20, 20, 20)',
                '--checkout-radius': '8px',
                '--checkout-control-radius': '8px',
                '--checkout-font': "Inter, 'Helvetica Neue', sans-serif",
            },
        );
        assert.deepEqual(
            appearanceToCssVariables({
                variables: {
                    colorPrimary: 'red; background: url(https://evil.test)',
                    colorBackground: 'url(javascript:alert(1))',
                    borderRadius: '8px }',
                    fontFamily: 'x</style><script>',
                    unknown: '#fff',
                },
            }),
            {},
        );
        assert.deepEqual(appearanceToCssVariables(undefined), {});
    });

    it('maps public payment statuses to what the SaaS receives', () => {
        assert.equal(embedPaymentStatus('approved'), 'approved');
        assert.equal(embedPaymentStatus('awaiting_payment'), 'pending');
        assert.equal(embedPaymentStatus('requires_action'), 'requires_action');
        assert.equal(embedPaymentStatus('expired'), 'failed');
        assert.equal(embedPaymentStatus('disputed'), undefined);
        assert.deepEqual(
            embedPaymentSummary({
                status: 'approved',
                order: { id: 'ord_1' },
                payment: {
                    id: 'pay_1',
                    status: 'approved',
                    paymentMethod: 'card',
                    failureCode: null,
                },
            }),
            {
                status: 'approved',
                paymentMethod: 'card',
                paymentId: 'pay_1',
                orderId: 'ord_1',
                failureCode: null,
            },
        );
        assert.equal(
            embedPaymentSummary({ status: 'open', order: null, payment: null }),
            undefined,
        );
    });
});
