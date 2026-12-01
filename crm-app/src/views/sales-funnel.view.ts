import { AggregateOperations, defineView, ViewOpenRecordIn, ViewType, ViewVisibility } from 'twenty-sdk/define';

import { FIELD, OBJECT, VIEW } from 'src/constants/universal-identifiers';

// The sales funnel: move a card to change the stage.
export default defineView({
  universalIdentifier: VIEW.salesFunnel,
  name: 'Продажи · Воронка',
  objectUniversalIdentifier: OBJECT.lead,
  type: ViewType.KANBAN,
  icon: 'IconTargetArrow',
  position: 1,
  visibility: ViewVisibility.WORKSPACE,
  openRecordIn: ViewOpenRecordIn.SIDE_PANEL,
  mainGroupByFieldMetadataUniversalIdentifier: FIELD.lead.leadStage,
  shouldHideEmptyGroups: false,
  kanbanAggregateOperation: AggregateOperations.COUNT,
  fields: [
    { universalIdentifier: '7bdbb79e-e687-432b-b374-8cad75895da8', fieldMetadataUniversalIdentifier: FIELD.lead.placeCategory, position: 0, isVisible: true, size: 140 },
    { universalIdentifier: '00859e8e-3f90-4931-bbec-864692e8edd8', fieldMetadataUniversalIdentifier: FIELD.lead.address, position: 1, isVisible: true, size: 200 },
    { universalIdentifier: 'd9d498dd-f9d4-4d0b-be3b-049c77badc8c', fieldMetadataUniversalIdentifier: FIELD.lead.phones, position: 2, isVisible: true, size: 160 },
    { universalIdentifier: 'fd20f347-7ef3-4483-8218-07045a9ca0f3', fieldMetadataUniversalIdentifier: FIELD.lead.website, position: 3, isVisible: true, size: 180 },
    { universalIdentifier: '8331017b-78bc-429d-a4ee-cfba1f9a287e', fieldMetadataUniversalIdentifier: FIELD.lead.restaurant, position: 4, isVisible: true, size: 180 },
  ],
  groups: [
    { universalIdentifier: '7836a056-6e3f-4523-854a-7dfb53145b05', fieldValue: 'NEW', position: 0, isVisible: true },
    { universalIdentifier: '68fe8366-571c-474a-9054-8d00bfe7c86e', fieldValue: 'CONTACTED', position: 1, isVisible: true },
    { universalIdentifier: 'd275c868-0a8a-49cd-857a-92048f72c29f', fieldValue: 'DEMO', position: 2, isVisible: true },
    { universalIdentifier: '5619b7eb-441e-4222-9703-ead62d7c5073', fieldValue: 'SIGNED', position: 3, isVisible: true },
    { universalIdentifier: 'e7db3d60-9d22-4c48-91a7-7b2640239263', fieldValue: 'LOST', position: 4, isVisible: true },
    { universalIdentifier: '7a03970b-4326-41a1-9cd3-977e36ea9401', fieldValue: '', position: 5, isVisible: false },
  ],
});
