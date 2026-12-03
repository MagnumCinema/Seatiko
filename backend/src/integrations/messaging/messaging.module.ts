import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LogMailTransport, MailModule, Mailer as NestMailer, SmtpTransport } from '@nestjs/mail';
import type { Env } from '../../config/env.schema.js';
import { Clock } from '../../core/time/time.js';
import { Mailer } from './mailer.js';
import { OutboxController } from './outbox.controller.js';
import { OutboxMailer } from './outbox-mailer.js';
import { OutboxRepository } from './outbox.repository.js';
import { OutboxPushSender, PushSender, WebPushSender } from './push-sender.js';
import { HttpSmsSender, OutboxSmsSender, SmsSender } from './sms-sender.js';
import { SmtpMailer } from './smtp-mailer.js';

/**
 * Outbound messages to people: email, SMS and web push. Global: inject `Mailer`, `SmsSender`,
 * `PushSender`. Each *_TRANSPORT=outbox (default) only records messages in outbound_messages;
 * MAIL_TRANSPORT=smtp delivers through SMTP_URL, SMS_TRANSPORT=http through SMS_HTTP_URL,
 * PUSH_TRANSPORT=webpush with the WEB_PUSH_* VAPID keys.
 */
@Global()
@Module({
  imports: [
    MailModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const url = config.get('SMTP_URL', { infer: true });
        const smtp = config.get('MAIL_TRANSPORT', { infer: true }) === 'smtp' && url;
        return {
          // The log transport is never reached in outbox mode: OutboxMailer does not call @nestjs/mail.
          transport: smtp ? new SmtpTransport({ url, pool: true }) : new LogMailTransport({ body: false }),
          from: config.get('MAIL_FROM', { infer: true }),
          // A person waits for the answer (e.g. "send me a link"): retry briefly, then record FAILED.
          retry: { attempts: 2, backoff: { delay: '500ms', maxDelay: '2s' } },
        };
      },
    }),
  ],
  controllers: [OutboxController],
  providers: [
    OutboxRepository,
    {
      provide: Mailer,
      inject: [ConfigService, OutboxRepository, Clock, NestMailer],
      useFactory: (config: ConfigService<Env, true>, outbox: OutboxRepository, clock: Clock, nest: NestMailer): Mailer =>
        config.get('MAIL_TRANSPORT', { infer: true }) === 'smtp'
          ? new SmtpMailer(outbox, clock, nest)
          : new OutboxMailer(outbox, clock, config.get('APP_ENV', { infer: true }) === 'production'),
    },
    {
      provide: SmsSender,
      inject: [ConfigService, OutboxRepository, Clock],
      useFactory: (config: ConfigService<Env, true>, outbox: OutboxRepository, clock: Clock): SmsSender =>
        config.get('SMS_TRANSPORT', { infer: true }) === 'http'
          ? new HttpSmsSender(outbox, clock, {
              url: config.get('SMS_HTTP_URL', { infer: true })!,
              token: config.get('SMS_HTTP_TOKEN', { infer: true }),
              from: config.get('SMS_FROM', { infer: true }),
            })
          : new OutboxSmsSender(outbox, clock),
    },
    {
      provide: PushSender,
      inject: [ConfigService, OutboxRepository, Clock],
      useFactory: (config: ConfigService<Env, true>, outbox: OutboxRepository, clock: Clock): PushSender =>
        config.get('PUSH_TRANSPORT', { infer: true }) === 'webpush'
          ? new WebPushSender(outbox, clock, {
              publicKey: config.get('WEB_PUSH_PUBLIC_KEY', { infer: true })!,
              privateKey: config.get('WEB_PUSH_PRIVATE_KEY', { infer: true })!,
              subject: config.get('WEB_PUSH_SUBJECT', { infer: true }),
            })
          : new OutboxPushSender(outbox, clock),
    },
  ],
  exports: [Mailer, SmsSender, PushSender, OutboxRepository],
})
export class MessagingModule {}
