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

type Chart = {
  universalIdentifier: string;
  title: string;
  object: 'company' | 'reservation';
  groupBy?: string;
  filterId: string;
  position: { row: number; column: number; rowSpan: number; columnSpan: number };
};

// Counts only records that came from Seatiko (leads added by hand have no Seatiko id).
const chart = ({ universalIdentifier, title, object, groupBy, filterId, position }: Chart) => {
  const isCompany = object === 'company';
  const base = {
    timezone: 'Europe/Chisinau',
    firstDayOfTheWeek: 1,
    displayDataLabel: true,
    aggregateOperation: AggregateOperations.COUNT,
    aggregateFieldMetadataUniversalIdentifier: isCompany ? COMPANY.fields.id.universalIdentifier : RESERVATION_ID,
    filter: {
      recordFilters: [
        {
          id: filterId,
          type: 'TEXT',
          label: 'Seatiko ID',
          value: '',
          operand: 'IS_NOT_EMPTY',
          displayValue: '',
          fieldMetadataUniversalIdentifier: isCompany ? FIELD.company.seatikoId : FIELD.reservation.seatikoReservationId,
        },
      ],
      recordFilterGroups: [],
    },
  };
  return {
    universalIdentifier,
    title,
    type: WidgetType.GRAPH,
    objectUniversalIdentifier: isCompany ? COMPANY.universalIdentifier : OBJECT.reservation,
    position: { ...position, layoutMode: 'GRID' as const },
    configuration: groupBy
      ? {
          ...base,
          configurationType: 'BAR_CHART' as const,
          primaryAxisGroupByFieldMetadataUniversalIdentifier: groupBy,
          primaryAxisOrderBy: 'FIELD_ASC' as const,
          axisNameDisplay: 'NONE' as const,
          displayLegend: false,
          layout: 'VERTICAL' as const,
          color: 'blue',
        }
      : { ...base, configurationType: 'AGGREGATE_CHART' as const },
  };
};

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
        chart({ universalIdentifier: DASHBOARD.widgets.applications, title: 'Заявки ресторанов', object: 'company', filterId: 'f8a38642-5b39-4761-a701-3e7f7a4d0d17', position: { row: 0, column: 0, rowSpan: 2, columnSpan: 6 } }),
        chart({ universalIdentifier: DASHBOARD.widgets.reservations, title: 'Бронирования', object: 'reservation', filterId: 'faba1b48-82fd-4e72-a405-859450011770', position: { row: 0, column: 6, rowSpan: 2, columnSpan: 6 } }),
        chart({ universalIdentifier: DASHBOARD.widgets.applicationsByStatus, title: 'Заявки по статусам', object: 'company', groupBy: FIELD.company.restaurantStatus, filterId: '151762b6-d4f4-4db9-9371-7a0ee807297c', position: { row: 2, column: 0, rowSpan: 6, columnSpan: 6 } }),
        chart({ universalIdentifier: DASHBOARD.widgets.reservationsByStatus, title: 'Бронирования по статусам', object: 'reservation', groupBy: FIELD.reservation.bookingStatus, filterId: '52130884-21cf-4305-9cd1-dee29d772ddb', position: { row: 2, column: 6, rowSpan: 6, columnSpan: 6 } }),
        chart({ universalIdentifier: DASHBOARD.widgets.applicationsByCity, title: 'Заявки по городам', object: 'company', groupBy: FIELD.company.cityName, filterId: '14e6af79-dd36-4bf6-ac9a-29c48a74494a', position: { row: 8, column: 0, rowSpan: 6, columnSpan: 12 } }),
      ],
    },
  ],
});
