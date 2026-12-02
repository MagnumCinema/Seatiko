import { defineSkill } from 'twenty-sdk/define';

import { AI } from 'src/constants/universal-identifiers';

export default defineSkill({
  universalIdentifier: AI.restaurantSummary,
  name: 'restaurant-summary',
  label: 'Сводка по ресторану',
  description: 'Здоровье ресторана за 30 дней и по месяцам',
  icon: 'IconReportAnalytics',
  content: `Сводка по ресторану:
1. Найди ресторан (Company). Цифры за 30 дней бери только из полей ресторана: reservations30d, guests30d, bookingsChange30d, noShowRate30d, cancelRate30d, revenue30dMdl, revenueChange30d, avgCheckPerGuestMdl, staffHours30d, revenuePerStaffHourMdl, bookingSources30d, bookingsToday, bookingsTomorrow. Не пересчитывай их из месяцев. bookingsChange30d и revenueChange30d — изменение в процентах к прошлым 30 дням (пиши «+12,5 %», не штуки и не MDL).
2. «Месяцы ресторанов» (venueMonths) нужны только для тренда: сравни последние полные месяцы и назови месяц. Текущий месяц ещё не закончен — его цифры не сравнивай с полными.
3. Дай 5–7 строк: брони и гости за 30 дней и изменение к прошлым 30 дням; неявки и отмены в %; выручка и чек на гостя; часы команды и выручка на час; откуда бронируют; брони сегодня и завтра.
4. Отметь, что требует внимания: неявки больше 20%, падение выручки или броней больше чем на 15%, ждущие запросы на изменение, открытые обращения по этому ресторану.
5. Закончи одним конкретным предложением, что команде сделать.`,
});
