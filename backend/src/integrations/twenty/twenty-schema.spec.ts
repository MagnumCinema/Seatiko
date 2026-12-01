import { type MetadataObject, schemaProblems, SYNCED_FIELDS } from './twenty.client.js';

// The Seatiko Twenty app (crm-app/) owns the CRM schema; the sync only checks it before writing.
const installed = (): MetadataObject[] =>
  Object.entries(SYNCED_FIELDS).map(([nameSingular, fields]) => ({
    id: nameSingular,
    nameSingular,
    fields: Object.entries(fields).map(([name, type]) => ({ id: `${nameSingular}.${name}`, name, type })),
  }));

describe('Twenty schema check', () => {
  it('passes when the Seatiko app is installed', () => {
    expect(schemaProblems(installed())).toEqual([]);
  });

  it('names missing objects, missing or inactive fields and wrong types', () => {
    const objects = installed().filter((o) => o.nameSingular !== 'eventRequest');
    const company = objects.find((o) => o.nameSingular === 'company')!;
    company.fields = company.fields.filter((f) => f.name !== 'seatikoId');
    company.fields.find((f) => f.name === 'restaurantStatus')!.type = 'TEXT';
    objects.find((o) => o.nameSingular === 'task')!.fields.find((f) => f.name === 'seatikoTaskKey')!.isActive = false;
    expect(schemaProblems(objects)).toEqual(['company.seatikoId', 'company.restaurantStatus (TEXT, expected SELECT)', 'task.seatikoTaskKey', 'eventRequest']);
  });
});
