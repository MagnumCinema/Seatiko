import {
  AggregateOperations,
  defineView,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS,
  ViewFilterOperand,
  ViewOpenRecordIn,
  ViewType,
  ViewVisibility,
} from 'twenty-sdk/define';

import { FIELD, VIEW } from 'src/constants/universal-identifiers';

const COMPANY = STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company;

// Restaurant applications by Seatiko status. Moving a card does not change the status:
// Seatiko decides it (moderation), so the field is read-only here.
export default defineView({
  universalIdentifier: VIEW.onboardingKanban,
  name: 'Seatiko · Подключение ресторанов',
  objectUniversalIdentifier: COMPANY.universalIdentifier,
  type: ViewType.KANBAN,
  icon: 'IconBuildingStore',
  position: 1,
  visibility: ViewVisibility.WORKSPACE,
  openRecordIn: ViewOpenRecordIn.SIDE_PANEL,
  mainGroupByFieldMetadataUniversalIdentifier: FIELD.company.restaurantStatus,
  shouldHideEmptyGroups: false,
  kanbanAggregateOperation: AggregateOperations.COUNT,
  fields: [
    { universalIdentifier: '17e15db8-2a42-4aad-99ff-153b398c82dc', fieldMetadataUniversalIdentifier: COMPANY.fields.name.universalIdentifier, position: 0, isVisible: true, size: 180 },
    { universalIdentifier: 'ce38ec98-ef27-468c-88ba-44c7e5df3cc3', fieldMetadataUniversalIdentifier: FIELD.company.restaurantStatus, position: 1, isVisible: true, size: 180 },
    { universalIdentifier: '7bd668da-f4ac-4237-a584-6c361855f131', fieldMetadataUniversalIdentifier: FIELD.company.cityName, position: 2, isVisible: true, size: 180 },
    { universalIdentifier: '7c997707-bb29-49ee-8836-627001f8dfaf', fieldMetadataUniversalIdentifier: FIELD.company.restaurantPhones, position: 3, isVisible: true, size: 180 },
    { universalIdentifier: 'f4c539df-3323-495b-a62c-5fa4fcef73db', fieldMetadataUniversalIdentifier: FIELD.company.restaurantEmails, position: 4, isVisible: true, size: 180 },
    { universalIdentifier: '7067d856-0f4a-49d3-a219-1d75b7aebedb', fieldMetadataUniversalIdentifier: FIELD.company.submittedAt, position: 5, isVisible: true, size: 180 },
    { universalIdentifier: 'ea8ee7ea-c55a-4a7a-899c-b80852b15a93', fieldMetadataUniversalIdentifier: FIELD.company.rejectReason, position: 6, isVisible: true, size: 180 },
  ],
  // Only companies that came from Seatiko (not leads the team added by hand).
  filters: [
    { universalIdentifier: '14284115-73a3-41c1-a03f-0260de683a93', fieldMetadataUniversalIdentifier: FIELD.company.seatikoId, operand: ViewFilterOperand.IS_NOT_EMPTY, value: '' },
  ],
  groups: [
    { universalIdentifier: 'eff2fc80-c077-4695-9833-5cb5234a02f9', fieldValue: 'DRAFT', position: 0, isVisible: true },
    { universalIdentifier: 'efa09896-b9b9-42ba-94b4-785fd57e798c', fieldValue: 'SUBMITTED', position: 1, isVisible: true },
    { universalIdentifier: '3c76ef93-fae7-4918-9ad2-52b4c22c314b', fieldValue: 'UNDER_REVIEW', position: 2, isVisible: true },
    { universalIdentifier: '191d14e3-6f41-4736-b0c8-97b05ad3873e', fieldValue: 'APPROVED', position: 3, isVisible: true },
    { universalIdentifier: '4da9eef8-4900-4054-b43e-514a6837f076', fieldValue: 'REJECTED', position: 4, isVisible: true },
    { universalIdentifier: '1ce8cf24-36b3-4a21-b43c-287046a58f1d', fieldValue: 'PUBLISHED', position: 5, isVisible: true },
    { universalIdentifier: '55a27165-9d53-4861-a8fb-50f55e739495', fieldValue: '', position: 6, isVisible: false },
  ],
});
