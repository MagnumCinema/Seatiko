import { AggregateOperations, defineView, ViewOpenRecordIn, ViewType, ViewVisibility } from 'twenty-sdk/define';

import { FIELD, OBJECT, VIEW } from 'src/constants/universal-identifiers';

// Owners' change requests by status; a card opens with the "было → стало" text and the decision buttons.
export default defineView({
  universalIdentifier: VIEW.moderationQueue,
  name: 'Модерация · Запросы на изменение',
  objectUniversalIdentifier: OBJECT.changeRequest,
  type: ViewType.KANBAN,
  icon: 'IconFileDiff',
  position: 1,
  visibility: ViewVisibility.WORKSPACE,
  openRecordIn: ViewOpenRecordIn.SIDE_PANEL,
  mainGroupByFieldMetadataUniversalIdentifier: FIELD.changeRequest.requestStatus,
  shouldHideEmptyGroups: false,
  kanbanAggregateOperation: AggregateOperations.COUNT,
  fields: [
    { universalIdentifier: 'c6f0d7a4-1b62-4f0e-9a1d-3e5b8c2f7a10', fieldMetadataUniversalIdentifier: FIELD.changeRequest.restaurant, position: 0, isVisible: true, size: 180 },
    { universalIdentifier: 'd2a9e1b7-4c83-4b5f-8e6a-9f1c0b3d5e21', fieldMetadataUniversalIdentifier: FIELD.changeRequest.changesText, position: 1, isVisible: true, size: 260 },
    { universalIdentifier: 'e8b1c3d5-7f94-4a2e-b6c8-0d2e4f6a8b32', fieldMetadataUniversalIdentifier: FIELD.changeRequest.submittedAt, position: 2, isVisible: true, size: 160 },
    { universalIdentifier: 'f4c2d6e8-0a15-4b3f-9c7d-1e3f5a7b9c43', fieldMetadataUniversalIdentifier: FIELD.changeRequest.reviewNote, position: 3, isVisible: true, size: 200 },
  ],
  groups: [
    { universalIdentifier: 'a1d3e5f7-2b46-4c8a-8d0e-2f4a6b8c0d54', fieldValue: 'PENDING', position: 0, isVisible: true },
    { universalIdentifier: 'b7e9f1a3-5c68-4d0b-9e2f-3a5b7c9d1e65', fieldValue: 'APPROVED', position: 1, isVisible: true },
    { universalIdentifier: 'c3f5a7b9-8d70-4e1c-a0f3-4b6c8d0e2f76', fieldValue: 'REJECTED', position: 2, isVisible: true },
    { universalIdentifier: 'd9a1b3c5-1e82-4f2d-b1a4-5c7d9e1f3a87', fieldValue: 'WITHDRAWN', position: 3, isVisible: true },
    { universalIdentifier: 'e5b7c9d1-4f94-4a3e-82b5-6d8e0f2a4b98', fieldValue: '', position: 4, isVisible: false },
  ],
});
