/** One email the platform sends (password reset, verification, staff invite…). */
export type OutgoingMail = {
  to: string;
  subject: string;
  /** Plain-text body; links go on their own line. */
  text: string;
  /** Optional HTML version (trusted markup built by the caller). */
  html?: string;
  /** What the message is, for the outbox: password_reset, email_verification, staff_invite… */
  kind: string;
  /** The account it goes to, when there is one. */
  userId?: string;
  /**
   * The body holds a one-time secret (reset or verification link): in production it is not
   * kept in outbound_messages, only delivered.
   */
  sensitive?: boolean;
};

export type MailStatus = 'LOGGED' | 'SENT' | 'FAILED';

/** What happened to one send: the outbox row and its status. */
export type MailReceipt = { id: string; status: MailStatus; transport: string };

/**
 * Sends email. Inject this port, never a transport: MAIL_TRANSPORT picks the
 * implementation (outbox = development, nothing leaves the server; smtp = real delivery).
 * Every send is recorded in outbound_messages. A delivery failure is recorded as FAILED and
 * reported in the receipt, never thrown: the caller's action (e.g. "send me a reset link")
 * must not fail or reveal anything because the mail server is down.
 */
export abstract class Mailer {
  /** outbox | smtp */
  abstract readonly transport: string;
  abstract send(mail: OutgoingMail): Promise<MailReceipt>;
}
