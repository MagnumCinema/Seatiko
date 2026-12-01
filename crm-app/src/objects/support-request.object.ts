import { defineObject, FieldType, OnDeleteAction, RelationType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD, OBJECT, OPTION } from 'src/constants/universal-identifiers';

const synced = { isUIEditable: false } as const;
const S = STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS;
const manyToOne = (joinColumnName: string) => ({ relationType: RelationType.MANY_TO_ONE, onDelete: OnDeleteAction.SET_NULL, joinColumnName });

// Requests to Seatiko support from the site's form (TWENTY_PLAN T4), written by the sync.
// The status is the team's: changing it here goes back to Seatiko and the person sees it.
export default defineObject({
  universalIdentifier: OBJECT.supportRequest,
  nameSingular: 'supportRequest',
  namePlural: 'supportRequests',
  labelSingular: 'Обращение',
  labelPlural: 'Обращения',
  description: 'Жалобы и вопросы гостей и заведений из формы на сайте Seatiko',
  icon: 'IconLifebuoy',
  isUICreatable: false,
  fields: [
    {
      universalIdentifier: FIELD.supportRequest.supportStatus,
      type: FieldType.SELECT,
      name: 'supportStatus',
      label: 'Статус',
      icon: 'IconProgressCheck',
      options: [
        { id: OPTION.supportStatus.NEW, value: 'NEW', label: 'Новое', position: 0, color: 'orange' },
        { id: OPTION.supportStatus.IN_PROGRESS, value: 'IN_PROGRESS', label: 'В работе', position: 1, color: 'blue' },
        { id: OPTION.supportStatus.RESOLVED, value: 'RESOLVED', label: 'Решено', position: 2, color: 'green' },
      ],
    },
    {
      universalIdentifier: FIELD.supportRequest.topic,
      type: FieldType.SELECT,
      name: 'topic',
      label: 'Тема',
      icon: 'IconTag',
      options: [
        { id: OPTION.supportTopic.BOOKING, value: 'BOOKING', label: 'Бронь', position: 0, color: 'blue' },
        { id: OPTION.supportTopic.COMPLAINT, value: 'COMPLAINT', label: 'Жалоба', position: 1, color: 'red' },
        { id: OPTION.supportTopic.VENUE, value: 'VENUE', label: 'Заведение', position: 2, color: 'purple' },
        { id: OPTION.supportTopic.ACCOUNT, value: 'ACCOUNT', label: 'Аккаунт', position: 3, color: 'gray' },
        { id: OPTION.supportTopic.OTHER, value: 'OTHER', label: 'Другое', position: 4, color: 'gray' },
      ],
      ...synced,
    },
    { universalIdentifier: FIELD.supportRequest.message, type: FieldType.TEXT, name: 'message', label: 'Сообщение', icon: 'IconMessage', ...synced },
    { universalIdentifier: FIELD.supportRequest.contactEmail, type: FieldType.EMAILS, name: 'contactEmail', label: 'Email для ответа', icon: 'IconMail', ...synced },
    { universalIdentifier: FIELD.supportRequest.contactName, type: FieldType.TEXT, name: 'contactName', label: 'Имя', icon: 'IconUser', ...synced },
    { universalIdentifier: FIELD.supportRequest.pageUrl, type: FieldType.TEXT, name: 'pageUrl', label: 'Страница сайта', icon: 'IconWorldWww', ...synced },
    { universalIdentifier: FIELD.supportRequest.submittedAt, type: FieldType.DATE_TIME, name: 'submittedAt', label: 'Отправлено', icon: 'IconSend', ...synced },
    { universalIdentifier: FIELD.supportRequest.resolvedAt, type: FieldType.DATE_TIME, name: 'resolvedAt', label: 'Решено', icon: 'IconCircleCheck', ...synced },
    { universalIdentifier: FIELD.supportRequest.seatikoSupportId, type: FieldType.TEXT, name: 'seatikoSupportId', label: 'ID обращения в Seatiko', icon: 'IconId', isAuditLogged: false, ...synced },
    {
      universalIdentifier: FIELD.supportRequest.person,
      type: FieldType.RELATION,
      name: 'person',
      label: 'Кто написал',
      icon: 'IconUser',
      ...synced,
      relationTargetObjectMetadataUniversalIdentifier: S.person.universalIdentifier,
      relationTargetFieldMetadataUniversalIdentifier: FIELD.person.supportRequests,
      universalSettings: manyToOne('personId'),
    },
    {
      universalIdentifier: FIELD.supportRequest.restaurant,
      type: FieldType.RELATION,
      name: 'restaurant',
      label: 'Ресторан',
      icon: 'IconBuildingStore',
      ...synced,
      relationTargetObjectMetadataUniversalIdentifier: S.company.universalIdentifier,
      relationTargetFieldMetadataUniversalIdentifier: FIELD.company.supportRequests,
      universalSettings: manyToOne('restaurantId'),
    },
    {
      universalIdentifier: FIELD.supportRequest.reservation,
      type: FieldType.RELATION,
      name: 'reservation',
      label: 'Бронь',
      icon: 'IconCalendarEvent',
      ...synced,
      relationTargetObjectMetadataUniversalIdentifier: OBJECT.reservation,
      relationTargetFieldMetadataUniversalIdentifier: FIELD.reservation.supportRequests,
      universalSettings: manyToOne('reservationId'),
    },
  ],
});
