import { defineField, FieldType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { FIELD, OPTION } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  universalIdentifier: FIELD.company.restaurantStatus,
  type: FieldType.SELECT,
  name: 'restaurantStatus',
  label: 'Статус в Seatiko',
  icon: 'IconProgressCheck',
  options: [
    { id: OPTION.restaurantStatus.DRAFT, value: 'DRAFT', label: 'Черновик', position: 0, color: 'gray' },
    { id: OPTION.restaurantStatus.SUBMITTED, value: 'SUBMITTED', label: 'Отправлена', position: 1, color: 'blue' },
    { id: OPTION.restaurantStatus.UNDER_REVIEW, value: 'UNDER_REVIEW', label: 'На проверке', position: 2, color: 'orange' },
    { id: OPTION.restaurantStatus.APPROVED, value: 'APPROVED', label: 'Одобрена', position: 3, color: 'turquoise' },
    { id: OPTION.restaurantStatus.REJECTED, value: 'REJECTED', label: 'Отклонена', position: 4, color: 'red' },
    { id: OPTION.restaurantStatus.PUBLISHED, value: 'PUBLISHED', label: 'Опубликована', position: 5, color: 'green' },
  ],
  isUIEditable: false,
});
