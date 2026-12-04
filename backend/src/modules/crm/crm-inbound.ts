import type { Clock } from '../../core/time/time.js';
import type { TwentyRecord } from '../../integrations/twenty/twenty.client.js';
import { applyPatch, validPatch } from '../applications/domain/application-rules.js';
import type { ApplicationPatch } from '../../database/schema/restaurant.js';
import type { CrmRepository } from './crm.repository.js';
import { editLocalized, phoneFromTwenty } from './domain/projection.js';

type LinkedKind = 'person' | 'company' | 'supportRequest' | 'eventRequest';
export type CrmEvent = { event?: string; eventName?: string; data?: TwentyRecord; record?: TwentyRecord; updatedFields?: string[] };

/** A change our own API key made (Twenty marks its source API): not a person's edit. */
export function isEcho(data: TwentyRecord | undefined): boolean {
  const source = ['updatedBy', 'createdBy'].map((k) => (data?.[k] as TwentyRecord | undefined)?.source).find((v) => typeof v === 'string') as string | undefined;
  return source?.toUpperCase() === 'API';
}

/** What an edit made in Twenty changes in Seatiko (the webhook is already verified). */
export class CrmInbound {
  constructor(
    private readonly repo: CrmRepository,
    private readonly clock: Clock,
    /** The sync under way, if any. */
    private readonly running: () => Promise<void> | undefined,
    /** Ask for a sync. */
    private readonly changed: () => void,
  ) {}

  /**
   * An edit counts only from the record the sync created for that Seatiko id: whoever retypes the id
   * field on another record cannot edit someone else.
   */
  private async isLinked(kind: LinkedKind, seatikoId: string, record: TwentyRecord): Promise<boolean> {
    // Taken before the lookup: the sync may finish while the lookup is still on its way back.
    const running = this.running();
    let link = await this.repo.link(kind, seatikoId);
    // Twenty can report an edit of a record the running sync has just created and not yet linked:
    // wait for that sync to save its links before judging.
    if (!link && running) {
      await running.catch(() => undefined);
      link = await this.repo.link(kind, seatikoId);
    }
    return Boolean(link) && link!.twentyId === record.id;
  }

  async apply(event: CrmEvent): Promise<boolean> {
    let data = event.data && Object.keys(event.data).length ? event.data : (event.record ?? {});
    const name = event.event || event.eventName || '';
    if (isEcho(data)) return false;
    const text = (r: TwentyRecord | undefined, k: string) => (typeof r?.[k] === 'string' ? (r[k] as string) : '');
    const num = (k: string) => (typeof data[k] === 'number' ? (data[k] as number) : undefined);
    const now = this.clock.now().toISOString();

    if (name === 'person.updated') {
      const userId = text(data, 'seatikoUserId');
      if (!userId || !(await this.isLinked('person', userId, data))) return false;
      const nm = data.name as TwentyRecord | undefined;
      const result = await this.repo.updateUserFromCrm(
        userId,
        { firstName: text(nm, 'firstName'), lastName: text(nm, 'lastName'), phone: phoneFromTwenty(data.phones as TwentyRecord), locale: text(data, 'seatikoLocale') },
        now,
      );
      return result === 'ok';
    }

    if (name === 'company.updated') {
      const appId = text(data, 'seatikoId');
      if (!appId || !(await this.isLinked('company', appId, data))) return false;
      if (event.updatedFields) {
        // Whole records arrive: import only changed editable fields, so a kanban drag cannot rewrite translations.
        const editable = ['name', 'restaurantDescription', 'cuisine', 'openingHours', 'restaurantPhones', 'restaurantEmails', 'domainName', 'cityId', 'latitude', 'longitude', 'priceLevel', 'averageCheckMdl', 'address'];
        data = Object.fromEntries(event.updatedFields.filter((f) => editable.includes(f) && f in data).map((f) => [f, data[f]]));
        if (!Object.keys(data).length) {
          this.changed(); // restore protected lifecycle fields
          return false;
        }
      }
      const app = await this.repo.application(appId);
      if (!app) return false;
      const patch: ApplicationPatch = {};
      if (text(data, 'name').trim()) patch.name = editLocalized(app.name, text(data, 'name').trim());
      if (text(data, 'restaurantDescription')) patch.description = editLocalized(app.description, text(data, 'restaurantDescription'));
      if (text(data, 'cuisine')) patch.cuisine = text(data, 'cuisine').split(',').map((s) => s.trim());
      if (text(data, 'openingHours')) patch.hours_text = text(data, 'openingHours');
      if (phoneFromTwenty(data.restaurantPhones as TwentyRecord)) patch.phone = phoneFromTwenty(data.restaurantPhones as TwentyRecord);
      if (text(data.restaurantEmails as TwentyRecord, 'primaryEmail')) patch.email = text(data.restaurantEmails as TwentyRecord, 'primaryEmail');
      if (text(data.domainName as TwentyRecord, 'primaryLinkUrl')) patch.website = text(data.domainName as TwentyRecord, 'primaryLinkUrl');
      if (text(data, 'cityId')) patch.city_id = text(data, 'cityId');
      if (num('latitude') !== undefined) patch.lat = num('latitude');
      if (num('longitude') !== undefined) patch.lng = num('longitude');
      if (num('priceLevel') !== undefined) patch.price_level = Math.trunc(num('priceLevel')!);
      if (num('averageCheckMdl') !== undefined) patch.average_check = Math.trunc(num('averageCheckMdl')!);
      if (text(data.address as TwentyRecord, 'addressStreet1')) patch.address = editLocalized(app.address, text(data.address as TwentyRecord, 'addressStreet1'));
      const cityIds = new Set((await this.repo.cities()).map((c) => c.id));
      if (!validPatch(patch, app, (c) => cityIds.has(c))) throw new Error('invalid_fields');
      const { next, changed, changes } = applyPatch(app, patch);
      if (changed.length) await this.repo.updateApplicationFromCrm(appId, next, changed, changes, now);
      this.changed();
      return true;
    }

    if (name === 'supportRequest.updated') {
      const id = text(data, 'seatikoSupportId');
      const status = text(data, 'supportStatus');
      if (!id || !status || !(await this.isLinked('supportRequest', id, data))) return false;
      if (!['NEW', 'IN_PROGRESS', 'RESOLVED'].includes(status)) throw new Error('invalid_status');
      const result = await this.repo.setSupportStatusFromCrm(id, status, now);
      if (result === 'ok') this.changed();
      return result === 'ok';
    }

    if (name === 'eventRequest.updated') {
      const id = text(data, 'seatikoInquiryId');
      const status = text(data, 'requestStatus');
      if (!id || !status || !(await this.isLinked('eventRequest', id, data))) return false;
      if (!['PENDING', 'CONTACTED', 'CONFIRMED'].includes(status)) throw new Error('invalid_status');
      const result = await this.repo.setInquiryStatusFromCrm(id, status, now);
      if (result === 'ok') this.changed();
      return result === 'ok';
    }

    // Shifts are planned on the site, bookings change through the CRM app's buttons (the booking
    // service, TWENTY_PLAN T3): put back whatever was edited in the CRM.
    if (name === 'staffShift.updated' || name === 'reservation.updated') {
      this.changed();
      return false;
    }
    return false;
  }
}
