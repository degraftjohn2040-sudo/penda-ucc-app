import { randomBytes } from 'node:crypto';

/**
 * PENDA service-fee payment provider abstraction.
 * IMPORTANT: this processes ONLY PENDA's own disclosed service fee.
 * It never collects, holds, transfers or settles accommodation rent,
 * deposits or balances (D-04, FR-146, FR-147).
 */
export interface FeePaymentInit {
  reference: string;
  amount: number;       // major units (GHS)
  currency: string;
  email: string;
  metadata: { purpose: 'service_fee'; hostel_id?: number; user_id: number; description: string };
}

export interface FeePaymentResult {
  provider: string;
  provider_ref: string;
  status: 'paid' | 'pending' | 'failed';
  authorization_url?: string;
  message: string;
}

export interface FeeProvider {
  name: string;
  initialize(p: FeePaymentInit): Promise<FeePaymentResult>;
  verify(reference: string): Promise<FeePaymentResult>;
}

/** Simulated provider for development, demos and tests. Deterministic and instant. */
class SimulatedProvider implements FeeProvider {
  name = 'simulated';
  async initialize(p: FeePaymentInit): Promise<FeePaymentResult> {
    return {
      provider: 'simulated',
      provider_ref: `SIM-${randomBytes(6).toString('hex').toUpperCase()}`,
      status: 'paid',
      authorization_url: `/pay/simulated/${p.reference}`,
      message: `PENDA service fee of GHS ${p.amount.toFixed(2)} paid (simulated). Accommodation rent is paid directly to the manager.`,
    };
  }
  async verify(reference: string): Promise<FeePaymentResult> {
    return { provider: 'simulated', provider_ref: `SIM-${reference}`, status: 'paid', message: 'Verified (simulated).' };
  }
}

/**
 * Paystack provider (Ghana). Real HTTP calls only when PAYSTACK_SECRET_KEY is set;
 * otherwise it reports a clear configuration error so the fee flow can fall back
 * to the simulated provider in development.
 */
class PaystackProvider implements FeeProvider {
  name = 'paystack';
  private secret = process.env.PAYSTACK_SECRET_KEY || '';

  private assertConfigured() {
    if (!this.secret) {
      throw new Error('Paystack is not configured. Set PAYSTACK_SECRET_KEY or use the simulated provider.');
    }
  }

  async initialize(p: FeePaymentInit): Promise<FeePaymentResult> {
    this.assertConfigured();
    const res = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.secret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: p.email,
        amount: Math.round(p.amount * 100), // pesewas
        currency: p.currency,
        reference: p.reference,
        metadata: p.metadata,
        callback_url: process.env.PAYSTACK_CALLBACK_URL,
      }),
    });
    const data: any = await res.json();
    if (!data?.status) {
      return { provider: 'paystack', provider_ref: p.reference, status: 'failed', message: data?.message || 'Could not start payment.' };
    }
    return {
      provider: 'paystack', provider_ref: data.data.reference,
      status: 'pending', authorization_url: data.data.authorization_url,
      message: 'Continue to Paystack to pay the PENDA service fee.',
    };
  }

  async verify(reference: string): Promise<FeePaymentResult> {
    this.assertConfigured();
    const res = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
      headers: { Authorization: `Bearer ${this.secret}` },
    });
    const data: any = await res.json();
    const status = data?.data?.status;
    return {
      provider: 'paystack', provider_ref: reference,
      status: status === 'success' ? 'paid' : status === 'failed' ? 'failed' : 'pending',
      message: data?.message || 'Verification checked.',
    };
  }
}

const providers: Record<string, FeeProvider> = {
  simulated: new SimulatedProvider(),
  paystack: new PaystackProvider(),
};

export function getFeeProvider(name: string): FeeProvider {
  return providers[name] ?? providers.simulated;
}
