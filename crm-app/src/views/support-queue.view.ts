import { AggregateOperations, defineView, ViewOpenRecordIn, ViewType, ViewVisibility } from 'twenty-sdk/define';

import { FIELD, OBJECT, VIEW } from 'src/constants/universal-identifiers';

export default defineView({
  universalIdentifier: VIEW.supportQueue,
  name: 'Поддержка · Обращения',
  objectUniversalIdentifier: OBJECT.supportRequest,
  type: ViewType.KANBAN,
  icon: 'IconLifebuoy',
  position: 1,
  visibility: ViewVisibility.WORKSPACE,
  openRecordIn: ViewOpenRecordIn.SIDE_PANEL,
  mainGroupByFieldMetadataUniversalIdentifier: FIELD.supportRequest.supportStatus,
  shouldHideEmptyGroups: false,
  kanbanAggregateOperation: AggregateOperations.COUNT,
  fields: [
    { universalIdentifier: '42bb20e5-52f5-4dd1-b172-95663817445a', fieldMetadataUniversalIdentifier: FIELD.supportRequest.topic, position: 0, isVisible: true, size: 140 },
    { universalIdentifier: '84cace51-16eb-4bc2-9081-16ac7e7d4feb', fieldMetadataUniversalIdentifier: FIELD.supportRequest.message, position: 1, isVisible: true, size: 260 },
    { universalIdentifier: 'ae6cd150-1f8f-49ba-8831-7ed23a0b5dd4', fieldMetadataUniversalIdentifier: FIELD.supportRequest.contactEmail, position: 2, isVisible: true, size: 200 },
    { universalIdentifier: '5c6a8a29-a787-47a4-b15b-3c5df8b6ef24', fieldMetadataUniversalIdentifier: FIELD.supportRequest.restaurant, position: 3, isVisible: true, size: 180 },
    { universalIdentifier: '3274b78e-e138-4bea-91d7-ba2e3d4b91eb', fieldMetadataUniversalIdentifier: FIELD.supportRequest.submittedAt, position: 4, isVisible: true, size: 160 },
  ],
  groups: [
    { universalIdentifier: 'ccb3362b-289e-4c5c-88c7-0dd948f7b82d', fieldValue: 'NEW', position: 0, isVisible: true },
    { universalIdentifier: '425f6e24-e052-4c31-878b-4afde414aef0', fieldValue: 'IN_PROGRESS', position: 1, isVisible: true },
    { universalIdentifier: '5cce4317-143f-43bb-b61e-f7dbcd12aff9', fieldValue: 'RESOLVED', position: 2, isVisible: true },
    { universalIdentifier: 'af524ecf-8f70-4aa7-b24e-bf6ea264c44c', fieldValue: '', position: 3, isVisible: false },
  ],
});
