export const APP_DISPLAY_NAME = 'Seatiko';
export const APP_DESCRIPTION = 'Рабочее место команды Seatiko: рестораны, модерация, поддержка, продажи и аналитика';
export const APPLICATION_UNIVERSAL_IDENTIFIER = 'd8d840aa-e895-4073-908e-764e224bff71';
export const DEFAULT_ROLE_UNIVERSAL_IDENTIFIER = 'f0eefcb3-c9af-41be-9f5a-2727e40fae6c';
export const HEALTH_CHECK_UNIVERSAL_IDENTIFIER = 'facc23cf-b143-4a05-827b-0e74d7b38de8';
export const POST_INSTALL_UNIVERSAL_IDENTIFIER = 'd5115d5e-0707-4636-bcc6-a225f5ed1940';

// Generated once and stable forever: Twenty matches the workspace's metadata by these.
export const OBJECT = {
  reservation: 'f162236b-678c-47ea-898c-db6300b77388',
  staffShift: '889bc8ea-fcc8-4238-b886-b8b9fc5045ef',
  eventRequest: 'ff7cb41e-8ad5-48b4-9e6c-6654c43bfd9a',
} as const;

export const FIELD = {
  company: {
    seatikoId: '4f36317d-6fde-4ffb-8a66-c9036d598f17',
    venueId: '9bb54ecc-fa23-4e59-94a2-b5dc6c135a58',
    restaurantStatus: '257acf1b-d235-41df-9b07-2bc0e5bde660',
    submittedAt: '72a64287-8e5c-4e8c-ac1a-fae21b413c4f',
    rejectReason: 'cea562e0-8709-4f1e-a221-286328f6504e',
    restaurantDescription: '45d5d252-8211-495a-8f6c-2282d4035c0c',
    cuisine: 'ccfd7314-ee24-47f2-8ff7-fcee1fb75edb',
    openingHours: '06dbbfa1-1fe5-4789-bc4a-3476a157934f',
    restaurantPhones: '38fc7cd4-df80-409d-9376-c020467ded4d',
    restaurantEmails: 'bf59a028-7d1b-4455-96af-ce9624f3df38',
    cityId: '132ac55c-924e-491b-a604-f505020f7746',
    cityName: 'a1003e26-afe2-4fa5-8217-31a1d4910725',
    latitude: 'de85fa0c-4ba0-4b68-a8d1-aa1fca63a81a',
    longitude: '3b4f4a82-e6fc-437b-8169-fa5228ae67d0',
    priceLevel: '84c334a6-f517-4092-ad07-150e00047cd8',
    averageCheckMdl: '7730d440-149b-467a-a20c-162ec5f17641',
    photoUrls: 'a8bc666c-b7d3-484f-8395-b9e2cd50f19d',
    staffCount: '2b9d7e4e-1ce9-4c19-92e9-9567c830d494',
    staffHoursThisWeek: 'ccecd831-dff9-4cbd-b838-7decb4a4937c',
    tablesCount: 'c93db7c8-0827-4526-bdce-f1fda4685be6',
    seatsCount: '5b824462-914a-44c3-9c23-da4c0b2fb03c',
    menuItemsCount: '1d4fafe9-218b-4f2b-b6e6-d0ad8aaf8135',
    reservations30d: '1df937a8-55ba-4892-9efe-a892cbd93bd6',
    orders30d: '118ab76d-e9b5-437c-a314-887cb5fa096b',
    revenue30dMdl: '93723a75-52a2-480a-82ff-545adb1087cd',
    seatikoUpdatedAt: '5853874a-6ee0-4c36-a422-17e36bc243ad',
    reservations: 'e160865a-fdf2-4b2c-9e05-6254569b589d',
    staffShifts: '6eebf051-9a04-49ca-b7b2-86689267fcc8',
    eventRequests: '05cf782d-f4ec-4451-8f8a-3904ac32d33b',
  },
  person: {
    seatikoUserId: 'b9306597-3d8c-4d34-9d0b-2becabd1a8e7',
    seatikoRole: 'e23deeff-1b4c-4fa3-81df-5a82f9056bbb',
    seatikoLocale: '860fe935-77b7-4826-8c77-4d0c7d84d413',
    shiftsThisWeek: 'ef8790af-eaa4-4282-b2b7-ad6e0c301773',
    hoursThisWeek: '1b36ec13-a514-4ade-8441-32fbbc208e1e',
    hoursThisMonth: '2c948fad-c111-4781-a5ea-30fa27716474',
    seatikoUpdatedAt: '661a37a5-84c8-4135-ba03-6e3b5f323dd3',
    reservations: '359c7bd7-81a9-4db3-ba4b-f8d2c1f7d656',
    staffShifts: '292abdc7-9eb1-4623-838e-8076e3d02e8c',
    eventRequests: '381864f1-a0a1-4051-9897-79b099759cc8',
  },
  task: {
    seatikoTaskKey: '4ae8416d-ed1f-4d3d-b005-39ef8a2fc1a0',
    seatikoApplicationId: 'a959863a-b286-4c6a-9451-874442adc550',
    seatikoAutoResolved: 'f30bcab6-835b-4866-9c4c-7665b4f0d0e7',
  },
  reservation: {
    reservedFor: '79a004e5-3c6c-4b51-bfeb-23a1661a36bb',
    guests: '261315df-1612-4326-8ac0-077311bb5240',
    tableNumber: 'cc94cb95-570b-45d8-8265-c9c59530ef64',
    bookingStatus: '3389eea2-ebfa-46ec-a5cd-a6634f6cd51b',
    source: '1e3c096d-6058-4c33-9175-74824fca2579',
    guestEmail: '00b314c0-cfab-4f03-be1d-f3db11f2447d',
    seatikoReservationId: '5e97e9f5-9001-4622-8f0c-7076f8bee405',
    seatikoUserId: 'bacd24ec-834b-44aa-ad29-84cf4d9113f4',
    seatikoVenueId: 'f9f31bd9-d38f-4de9-956f-264724a61208',
    seatikoTableId: '82dcbce9-671b-4f10-bff2-152dbe2953db',
    seatikoUpdatedAt: '6e218cc7-33f8-4772-94e1-0c83afbf19fc',
    restaurant: '478be580-32f4-42f2-8acb-aba5567f9570',
    guest: '4bea3247-f638-43c1-b73e-dd02a0403f34',
  },
  staffShift: {
    shiftDate: 'a9e9587a-7f8b-47c2-8d24-1d1baac23cd8',
    startTime: 'b9add8e6-1cde-4761-9812-f7b470d63997',
    endTime: 'e47feed1-177e-4587-a3ec-edbb6be16f83',
    hours: '5e39ae92-2dc7-46b0-bba0-e918fb177a30',
    roleName: 'bacb1825-570d-4db8-9c7e-6b4e3eaea4f8',
    shiftStatus: '4b82611b-d246-4e70-8bed-f3a88f05248e',
    note: '83efd4a3-d71b-4f08-9787-9fb9c95d2010',
    reason: '4d634082-8ace-4bc1-91bc-ed0b04a7be82',
    seatikoShiftId: '9932d6d5-c8c7-449d-b924-692a8ec93a0a',
    seatikoUpdatedAt: 'ea25fe72-c52d-44fd-bce6-743e9977c36f',
    employee: '224081d4-d2a6-4ed4-a659-1df2f462c415',
    restaurant: '54db10e6-957b-485f-9743-96d6f752454b',
  },
  eventRequest: {
    requestStatus: 'a7485e3c-5b97-4e88-ad3e-1bd3b616838c',
    eventType: '93e08125-c50c-4298-9729-a3c65fb7e486',
    guests: 'c5ed10a4-c899-4967-8832-3415a410cda3',
    preferredDate: '984a755a-4ffa-49fc-8e6b-af57e4e4d6a1',
    contactName: '0fc3cd76-4e74-4b01-862a-cf3a276db241',
    contactPhone: '73e8de0d-09e6-45ba-a08c-be5a4e208657',
    contactMethod: 'd7e53c19-1ad0-4e86-98d5-55e38608ae63',
    notes: '83d47308-3573-4c7c-b304-d7f03b4aad85',
    seatikoInquiryId: '9e012739-9620-474d-95f0-8446ff2a9c12',
    seatikoUpdatedAt: 'e97b9144-e623-4aa2-9687-aaf92ba908db',
    guest: '46e1c41b-5c1b-4f52-af8e-d9b7493efaae',
    restaurant: 'e530017a-e2b4-4c0a-bdd9-9eecbfe5fbc1',
  },
} as const;

export const OPTION = {
  restaurantStatus: {
    DRAFT: '0e6ae34d-c9c5-4516-8002-7f932183a965',
    SUBMITTED: '98f6443d-f1ea-4a55-b700-5da3129c09ce',
    UNDER_REVIEW: '1aed067a-f625-452f-83d6-13f046e3afea',
    APPROVED: '4b1b5c8f-38f0-49ce-8dac-6bf8c6e1e922',
    REJECTED: 'df270321-06e5-4854-a689-ee4a8853d80e',
    PUBLISHED: '463c1545-602a-4fcb-93aa-50035ac272b4',
  },
  bookingStatus: {
    PENDING: '76bbaec1-eb19-4dad-b4d6-af306f253e44',
    CONFIRMED: 'f1764aa4-e668-4e59-ad75-83ec6ae9a4ca',
    CHECKED_IN: '48277100-b328-4354-bb5c-74bbc0a81054',
    CANCELLED: '5de996f3-91a5-43f2-a374-60277f5d07c6',
    NO_SHOW: '8ee05412-d3af-44e6-bae7-b23c6bea5474',
  },
  source: {
    WEB: '6346e273-3315-457e-bb6f-24d633336874',
    ANDROID: '243ccfb8-5c32-4dda-b43e-bc18c90a8ae7',
    IOS: '078503fd-30a2-4bc6-85a9-ff72c33f1fd3',
    PHONE: 'd97936c8-c646-4aac-8bb0-cf62d76cd37e',
    WALK_IN: '18437475-a3b3-4c7f-a916-2fa021a4407c',
  },
  shiftStatus: {
    PENDING: '8a6ea4ee-ffa2-4cd3-9a3f-0c925d0a91e9',
    CONFIRMED: 'dc69ff5f-f644-4841-9441-537b278ce732',
    DECLINED: '17f65b1c-a5d1-4157-90f1-6bbf1b77ed54',
    SWAP_REQUESTED: '8fc83a4e-b3bf-48ad-aa32-056d8255a857',
  },
  requestStatus: {
    PENDING: '9cbd1a18-594c-4d49-8775-5cf47c1793fb',
    CONTACTED: 'b74bc499-e635-4a0d-92f3-aa075c703a8a',
    CONFIRMED: '5060be25-4c41-4622-8f64-6bc347bfeddb',
  },
} as const;

export const VIEW = {
  onboardingKanban: 'e8a5ffe2-98db-41e0-8e3e-4c9e737344d4',
} as const;

export const DASHBOARD = {
  layout: '77c5da07-c401-478f-8bb7-3b0dfbb89dc4',
  tab: '788fd58c-36b3-44a9-8265-112c9f374a85',
  record: 'd3b7d10e-dc4f-5bf9-b54d-2da803ef9572',
  widgets: {
    applications: '8382056d-289b-495b-b24a-2cecd5b7f0ac',
    reservations: 'f36df959-3910-4cb7-9606-6780023af795',
    applicationsByStatus: 'd51269c9-57ae-4830-9b54-000625f69d2e',
    reservationsByStatus: '34167fed-ce9b-4130-90c9-2884d2a5a4b4',
    applicationsByCity: '4d89f949-23ae-4ad8-9546-85ab9d2cc1bb',
  },
} as const;

export const NAVIGATION = {
  folder: '7cfda58c-cd3b-494b-a328-666770f7bce2',
  onboarding: '31b028e6-7f71-4431-ae9e-c00325b0cb55',
  reservations: 'c498eb6a-b4ac-4812-bc9d-aa360703ead3',
  staffShifts: '83abde6f-c36b-4415-bf33-ecbf88e9e54c',
  eventRequests: 'fab9350b-b50f-46e3-95dd-7c7192471b3a',
} as const;

export const ROLE = {
  sales: 'fea996b9-8328-402e-87d2-11a34c766f39',
  moderation: '40c7e775-141b-4831-9ecf-546d180d8f3f',
  support: '70f28389-7a9c-4df2-b49d-81a6d4663d4f',
  readOnly: '648471cb-cb90-4670-bd4f-df699ca830ad',
} as const;
