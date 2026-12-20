import { Global, Injectable, Logger, Module } from '@nestjs/common';

/**
 * Sends SMS / WhatsApp messages (one-time codes, points reminders, e-receipts).
 * With Twilio settings in .env it sends for real; without them it prints to the API console,
 * which is how you sign in as a customer during development.
 */
@Injectable()
export class NotifyService {
  private log = new Logger('Notify');

  get live() {
    return !!(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM);
  }

  async sms(to: string, body: string): Promise<void> {
    if (!this.live) {
      this.log.warn(`[dev, not sent] SMS to ${to}: ${body}`);
      return;
    }
    const sid = process.env.TWILIO_ACCOUNT_SID!;
    const from = process.env.TWILIO_FROM!; // "+65..." for SMS or "whatsapp:+65..." for WhatsApp
    const toAddr = from.startsWith('whatsapp:') ? `whatsapp:${to}` : to;
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: 'Basic ' + Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64'),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ To: toAddr, From: from, Body: body }),
    });
    if (!res.ok) {
      this.log.error(`SMS to ${to} failed: ${res.status} ${await res.text()}`);
      throw new Error('Could not send the message');
    }
  }
}

@Global()
@Module({ providers: [NotifyService], exports: [NotifyService] })
export class NotifyModule {}
