// Sends a letter from the clicking member's connected Gmail (Twenty's sendEmail). Server side only.
import { MetadataApiClient } from 'twenty-client-sdk/metadata';

import { textToEmailDocument } from 'src/email/templates';

export type EmailOutcome = 'sent' | 'no_mailbox' | 'no_address' | 'failed';

export async function sendTeamEmail(letter: { to: string; subject: string; text: string; target?: { objectNameSingular: string; recordId: string } }): Promise<EmailOutcome> {
  if (!letter.to.includes('@')) return 'no_address';
  const metadata = new MetadataApiClient();
  const { myConnectedAccounts } = await metadata.query({ myConnectedAccounts: { id: true, provider: true, authFailedAt: true } });
  const mailbox = myConnectedAccounts.find((a) => a.provider === 'google' && !a.authFailedAt);
  if (!mailbox) return 'no_mailbox';
  try {
    const { sendEmail } = await metadata.mutation({
      sendEmail: {
        __args: { input: { connectedAccountId: mailbox.id, to: letter.to, subject: letter.subject, body: JSON.stringify(textToEmailDocument(letter.text)), ...(letter.target ? { targetRecord: letter.target } : {}) } },
        success: true,
        error: true,
      },
    });
    return sendEmail?.success ? 'sent' : 'failed';
  } catch {
    return 'failed';
  }
}
