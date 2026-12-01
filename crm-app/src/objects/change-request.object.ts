import { defineObject, FieldType, OnDeleteAction, RelationType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD, OBJECT, OPTION } from 'src/constants/universal-identifiers';

const synced = { isUIEditable: false } as const;

// The owners' profile change requests (moderation queue, TWENTY_PLAN T3), written by the Seatiko sync.
// Decided with the "Одобрить изменение" / "Отклонить изменение" buttons, never by editing the status.
export default defineObject({
  universalIdentifier: OBJECT.changeRequest,
  nameSingular: 'changeRequest',
  namePlural: 'changeRequests',
  labelSingular: 'Запрос на изменение',
  labelPlural: 'Запросы на изменение',
  description: 'Изменения профиля, которые владелец опубликованного ресторана отправил на модерацию',
  icon: 'IconFileDiff',
  isUICreatable: false,
  fields: [
    {
      universalIdentifier: FIELD.changeRequest.requestStatus,
      type: FieldType.SELECT,
      name: 'requestStatus',
      label: 'Статус',
      icon: 'IconProgressCheck',
      options: [
        { id: OPTION.changeRequestStatus.PENDING, value: 'PENDING', label: 'Ждёт решения', position: 0, color: 'orange' },
        { id: OPTION.changeRequestStatus.APPROVED, value: 'APPROVED', label: 'Одобрен', position: 1, color: 'green' },
        { id: OPTION.changeRequestStatus.REJECTED, value: 'REJECTED', label: 'Отклонён', position: 2, color: 'red' },
        { id: OPTION.changeRequestStatus.WITHDRAWN, value: 'WITHDRAWN', label: 'Отозван владельцем', position: 3, color: 'gray' },
      ],
      ...synced,
    },
    { universalIdentifier: FIELD.changeRequest.changesText, type: FieldType.TEXT, name: 'changesText', label: 'Было → стало', icon: 'IconFileDiff', ...synced },
    { universalIdentifier: FIELD.changeRequest.photosAdded, type: FieldType.TEXT, name: 'photosAdded', label: 'Новые фото', icon: 'IconPhotoPlus', ...synced },
    { universalIdentifier: FIELD.changeRequest.photosRemoved, type: FieldType.TEXT, name: 'photosRemoved', label: 'Снять фото', icon: 'IconPhotoMinus', ...synced },
    { universalIdentifier: FIELD.changeRequest.submittedAt, type: FieldType.DATE_TIME, name: 'submittedAt', label: 'Отправлен', icon: 'IconSend', ...synced },
    { universalIdentifier: FIELD.changeRequest.reviewedAt, type: FieldType.DATE_TIME, name: 'reviewedAt', label: 'Решён', icon: 'IconGavel', ...synced },
    { universalIdentifier: FIELD.changeRequest.reviewNote, type: FieldType.TEXT, name: 'reviewNote', label: 'Комментарий модерации', icon: 'IconMessage', ...synced },
    { universalIdentifier: FIELD.changeRequest.seatikoChangeRequestId, type: FieldType.TEXT, name: 'seatikoChangeRequestId', label: 'ID запроса в Seatiko', icon: 'IconId', isAuditLogged: false, ...synced },
    {
      universalIdentifier: FIELD.changeRequest.restaurant,
      type: FieldType.RELATION,
      name: 'restaurant',
      label: 'Ресторан',
      icon: 'IconBuildingStore',
      ...synced,
      relationTargetObjectMetadataUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
      relationTargetFieldMetadataUniversalIdentifier: FIELD.company.changeRequests,
      universalSettings: { relationType: RelationType.MANY_TO_ONE, onDelete: OnDeleteAction.CASCADE, joinColumnName: 'restaurantId' },
    },
  ],
});
