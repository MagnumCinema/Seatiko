import {
  AggregateOperations,
  definePageLayout,
  getFieldUniversalIdentifier,
  PageLayoutTabLayoutMode,
  PageLayoutType,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS,
  WidgetType,
} from 'twenty-sdk/define';

import { APPLICATION_UNIVERSAL_IDENTIFIER, DASHBOARD, FIELD, OBJECT } from 'src/constants/universal-identifiers';

const COMPANY = STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company;
const RESERVATION_ID = getFieldUniversalIdentifier({
  applicationUniversalIdentifier: APPLICATION_UNIVERSAL_IDENTIFIER,
  objectUniversalIdentifier: OBJECT.reservation,
  name: 'id',
});

// Each chart counts only records that came from Seatiko (leads added by hand have no Seatiko id).
const SOURCES = {
  company: { object: COMPANY.universalIdentifier, id: COMPANY.fields.id.universalIdentifier, seatikoId: FIELD.company.seatikoId },
  reservation: { object: OBJECT.reservation, id: RESERVATION_ID, seatikoId: FIELD.reservation.seatikoReservationId },
  venueMonth: { object: OBJECT.venueMonth, id: FIELD.venueMonth.seatikoMonthKey, seatikoId: FIELD.venueMonth.seatikoMonthKey },
  lead: { object: OBJECT.lead, id: FIELD.lead.seatikoPlaceId, seatikoId: FIELD.lead.seatikoPlaceId },
} as const;

type Chart = {
  universalIdentifier: string;
  title: string;
  source: keyof typeof SOURCES;
  filterId: string;
  position: { row: number; column: number; rowSpan: number; columnSpan: number };
  // A number field summed or averaged; without it the chart counts records.
  value?: { field: string; operation: AggregateOperations };
  groupBy?: string;
  byMonth?: boolean;
};

const chart = ({ universalIdentifier, title, source, filterId, position, value, groupBy, byMonth }: Chart) => {
  const from = SOURCES[source];
  const base = {
    timezone: 'Europe/Chisinau',
    firstDayOfTheWeek: 1,
    displayDataLabel: true,
    aggregateOperation: value?.operation ?? AggregateOperations.COUNT,
    aggregateFieldMetadataUniversalIdentifier: value?.field ?? from.id,
    filter: {
      recordFilters: [
        { id: filterId, type: 'TEXT', label: 'Seatiko ID', value: '', operand: 'IS_NOT_EMPTY', displayValue: '', fieldMetadataUniversalIdentifier: from.seatikoId },
      ],
      recordFilterGroups: [],
    },
  };
  return {
    universalIdentifier,
    title,
    type: WidgetType.GRAPH,
    objectUniversalIdentifier: from.object,
    position: { ...position, layoutMode: 'GRID' as const },
    configuration: groupBy
      ? {
          ...base,
          configurationType: 'BAR_CHART' as const,
          primaryAxisGroupByFieldMetadataUniversalIdentifier: groupBy,
          ...(byMonth ? { primaryAxisDateGranularity: 'MONTH' as const } : {}),
          primaryAxisOrderBy: 'FIELD_ASC' as const,
          axisNameDisplay: 'NONE' as const,
          displayLegend: false,
          layout: 'VERTICAL' as const,
          color: 'blue',
        }
      : { ...base, configurationType: 'AGGREGATE_CHART' as const },
  };
};

const W = DASHBOARD.widgets;
const tile = (column: number) => ({ row: 0, column, rowSpan: 2, columnSpan: 3 });
const half = (row: number, column: number) => ({ row, column, rowSpan: 6, columnSpan: 6 });

// The post-install hook creates the dashboard record that opens this layout.
export default definePageLayout({
  universalIdentifier: DASHBOARD.layout,
  name: 'Seatiko — обзор',
  type: PageLayoutType.DASHBOARD,
  tabs: [
    {
      universalIdentifier: DASHBOARD.tab,
      title: 'Показатели',
      position: 0,
      layoutMode: PageLayoutTabLayoutMode.GRID,
      widgets: [
        chart({ universalIdentifier: W.applications, title: 'Заявки ресторанов', source: 'company', filterId: 'f8a38642-5b39-4761-a701-3e7f7a4d0d17', position: tile(0) }),
        chart({ universalIdentifier: W.reservations, title: 'Бронирования', source: 'reservation', filterId: 'faba1b48-82fd-4e72-a405-859450011770', position: tile(3) }),
        chart({ universalIdentifier: W.guests30d, title: 'Гостей за 30 дней', source: 'company', filterId: '7a612956-6064-4c73-8d93-3fe6d5d0dd2f', position: tile(6), value: { field: FIELD.company.guests30d, operation: AggregateOperations.SUM } }),
        chart({ universalIdentifier: W.revenue30d, title: 'Выручка за 30 дней, MDL', source: 'company', filterId: '97a82755-04d7-4b25-961f-ce0bb5d05a81', position: tile(9), value: { field: FIELD.company.revenue30dMdl, operation: AggregateOperations.SUM } }),
        chart({ universalIdentifier: W.revenueByMonth, title: 'Выручка по месяцам, MDL', source: 'venueMonth', filterId: '2eec0a02-d5b3-4c5d-a755-d7418a5dfe1d', position: half(2, 0), value: { field: FIELD.venueMonth.revenueMdl, operation: AggregateOperations.SUM }, groupBy: FIELD.venueMonth.month, byMonth: true }),
        chart({ universalIdentifier: W.bookingsByMonth, title: 'Брони по месяцам', source: 'venueMonth', filterId: 'd14dd1f1-8f3e-40b5-a778-31deee3adc3e', position: half(2, 6), value: { field: FIELD.venueMonth.bookings, operation: AggregateOperations.SUM }, groupBy: FIELD.venueMonth.month, byMonth: true }),
        chart({ universalIdentifier: W.revenueByRestaurant, title: 'Выручка по ресторанам за 30 дней, MDL', source: 'company', filterId: 'e0b3c1f4-3a52-4d8e-9a0b-6c1f2d7e8a91', position: half(8, 0), value: { field: FIELD.company.revenue30dMdl, operation: AggregateOperations.SUM }, groupBy: COMPANY.fields.name.universalIdentifier }),
        chart({ universalIdentifier: W.noShowByRestaurant, title: 'Неявки по ресторанам за 30 дней, %', source: 'company', filterId: '5c2d8e7a-1b4f-4e6a-8d3c-9f0a2b7e4c15', position: half(8, 6), value: { field: FIELD.company.noShowRate30d, operation: AggregateOperations.AVG }, groupBy: COMPANY.fields.name.universalIdentifier }),
        chart({ universalIdentifier: W.applicationsByStatus, title: 'Заявки по статусам', source: 'company', filterId: '151762b6-d4f4-4db9-9371-7a0ee807297c', position: half(14, 0), groupBy: FIELD.company.restaurantStatus }),
        chart({ universalIdentifier: W.reservationsByStatus, title: 'Бронирования по статусам', source: 'reservation', filterId: '52130884-21cf-4305-9cd1-dee29d772ddb', position: half(14, 6), groupBy: FIELD.reservation.bookingStatus }),
        chart({ universalIdentifier: W.leadsByStage, title: 'Воронка продаж: лиды по этапам', source: 'lead', filterId: 'b4d6e8f0-2a3c-4e5f-9a1b-3c5d7e9f1a20', position: { row: 26, column: 0, rowSpan: 6, columnSpan: 12 }, groupBy: FIELD.lead.leadStage }),
        chart({ universalIdentifier: W.applicationsByCity, title: 'Заявки по городам', source: 'company', filterId: '14e6af79-dd36-4bf6-ac9a-29c48a74494a', position: { row: 20, column: 0, rowSpan: 6, columnSpan: 12 }, groupBy: FIELD.company.cityName }),
      ],
    },
  ],
});
